package handler

import (
	"net/http"
	"time"
)

type Request struct {
	ID        string    `json:"id"`
	Hash      string    `json:"hash"`
	FileName  string    `json:"file_name,omitempty"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"created_at"`
}

func (h *Handler) CreateRequest(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	if deviceID == "" {
		http.Error(w, "X-Device-ID header required", http.StatusBadRequest)
		return
	}

	var req struct {
		Hash string `json:"hash"`
	}
	if err := readJSON(r, &req); err != nil || req.Hash == "" {
		http.Error(w, "hash is required", http.StatusBadRequest)
		return
	}

	// Reject duplicate pending/matched/transferring request for same file from same device
	var existingCount int
	err := h.pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FROM requests
		WHERE hash = $1 AND user_id = $2 AND requester = $3 AND status IN ('pending', 'matched', 'transferring')`,
		req.Hash, userID, deviceID).Scan(&existingCount)
	if err == nil && existingCount > 0 {
		http.Error(w, "a request for this file is already in progress", http.StatusConflict)
		return
	}

	// Verify file has active sources from OTHER devices
	var otherSourceCount int
	err = h.pool.QueryRow(r.Context(), `
		SELECT COUNT(*) FROM sources
		WHERE hash = $1 AND user_id = $2 AND revoked_at IS NULL AND device_id != $3`,
		req.Hash, userID, deviceID).Scan(&otherSourceCount)
	if err != nil || otherSourceCount == 0 {
		http.Error(w, "no sources available from other sessions", http.StatusBadRequest)
		return
	}

	var result Request
	err = h.pool.QueryRow(r.Context(), `
		INSERT INTO requests (hash, user_id, requester)
		VALUES ($1, $2, $3)
		RETURNING id, hash, status, created_at`,
		req.Hash, userID, deviceID).Scan(&result.ID, &result.Hash, &result.Status, &result.CreatedAt)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	// Notify source devices via WebSocket
	rows, _ := h.pool.Query(r.Context(), `
		SELECT s.device_id FROM sources s
		WHERE s.hash = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND s.device_id != $3`,
		req.Hash, userID, deviceID)
	if rows != nil {
		defer rows.Close()
		var fileName string
		h.pool.QueryRow(r.Context(),
			"SELECT name FROM files WHERE hash = $1 AND user_id = $2",
			req.Hash, userID).Scan(&fileName)

		for rows.Next() {
			var srcDeviceID string
			rows.Scan(&srcDeviceID)
			h.hub.Send(srcDeviceID, map[string]any{
				"type": "job:new",
				"data": map[string]any{
					"request_id":       result.ID,
					"file_name":        fileName,
					"file_hash":        req.Hash,
					"requester_device": deviceID,
				},
			})
		}
	}

	writeJSON(w, http.StatusCreated, result)
}

func (h *Handler) ListRequests(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	if deviceID == "" {
		http.Error(w, "X-Device-ID header required", http.StatusBadRequest)
		return
	}

	// Outgoing requests
	outRows, err := h.pool.Query(r.Context(), `
		SELECT r.id, r.hash, f.name, r.status, r.created_at
		FROM requests r JOIN files f ON f.hash = r.hash AND f.user_id = r.user_id
		WHERE r.user_id = $1 AND r.requester = $2
		ORDER BY r.created_at DESC`, userID, deviceID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	defer outRows.Close()

	outgoing := []Request{}
	for outRows.Next() {
		var req Request
		outRows.Scan(&req.ID, &req.Hash, &req.FileName, &req.Status, &req.CreatedAt)
		outgoing = append(outgoing, req)
	}

	// Incoming requests (files this device is a source for)
	inRows, err := h.pool.Query(r.Context(), `
		SELECT r.id, r.hash, f.name, r.status, r.created_at
		FROM requests r
		JOIN files f ON f.hash = r.hash AND f.user_id = r.user_id
		JOIN sources s ON s.hash = r.hash AND s.user_id = r.user_id AND s.device_id = $2
		WHERE r.user_id = $1 AND r.status IN ('pending', 'matched', 'transferring') AND s.revoked_at IS NULL
		ORDER BY r.created_at DESC`, userID, deviceID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	defer inRows.Close()

	incoming := []Request{}
	for inRows.Next() {
		var req Request
		inRows.Scan(&req.ID, &req.Hash, &req.FileName, &req.Status, &req.CreatedAt)
		incoming = append(incoming, req)
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"outgoing": outgoing,
		"incoming": incoming,
	})
}

func (h *Handler) DeleteRequest(w http.ResponseWriter, r *http.Request, userID string) {
	id := r.PathValue("id")

	tag, err := h.pool.Exec(r.Context(), `
		DELETE FROM requests WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'matched')`,
		id, userID)
	if err != nil || tag.RowsAffected() == 0 {
		http.Error(w, "request not found or not cancellable", http.StatusNotFound)
		return
	}

	h.hub.UnregisterTransfer(id)
	h.notifyCatalogUpdate(userID)
	w.WriteHeader(http.StatusNoContent)
}
