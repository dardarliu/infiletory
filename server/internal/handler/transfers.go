package handler

import "net/http"

func (h *Handler) AcceptTransfer(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	if deviceID == "" {
		http.Error(w, "X-Device-ID header required", http.StatusBadRequest)
		return
	}

	var req struct {
		RequestID string `json:"request_id"`
	}
	if err := readJSON(r, &req); err != nil || req.RequestID == "" {
		http.Error(w, "request_id is required", http.StatusBadRequest)
		return
	}

	// Verify this device is an active source for the requested file
	var hash, requesterDevice string
	err := h.pool.QueryRow(r.Context(), `
		SELECT r.hash, r.requester FROM requests r
		WHERE r.id = $1 AND r.user_id = $2 AND r.status = 'pending'`,
		req.RequestID, userID).Scan(&hash, &requesterDevice)
	if err != nil {
		http.Error(w, "request not found or not pending", http.StatusNotFound)
		return
	}

	var isSource bool
	h.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM sources WHERE hash = $1 AND user_id = $2 AND device_id = $3 AND revoked_at IS NULL)`,
		hash, userID, deviceID).Scan(&isSource)
	if !isSource {
		http.Error(w, "you are not an active source for this file", http.StatusForbidden)
		return
	}

	_, err = h.pool.Exec(r.Context(), `
		UPDATE requests SET status = 'matched' WHERE id = $1 AND status = 'pending'`,
		req.RequestID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	// Register transfer peers for targeted signal forwarding
	h.hub.RegisterTransfer(req.RequestID, deviceID, requesterDevice)

	// Notify requester
	h.hub.Send(requesterDevice, map[string]any{
		"type": "transfer:matched",
		"data": map[string]any{
			"request_id":    req.RequestID,
			"source_device": deviceID,
		},
	})

	h.notifyCatalogUpdate(userID)

	w.WriteHeader(http.StatusOK)
}

func (h *Handler) CompleteTransfer(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	if deviceID == "" {
		http.Error(w, "X-Device-ID header required", http.StatusBadRequest)
		return
	}

	var req struct {
		RequestID string `json:"request_id"`
		Hash      string `json:"hash"`
	}
	if err := readJSON(r, &req); err != nil || req.RequestID == "" || req.Hash == "" {
		http.Error(w, "request_id and hash are required", http.StatusBadRequest)
		return
	}

	var expectedHash string
	err := h.pool.QueryRow(r.Context(), `
		SELECT hash FROM requests WHERE id = $1 AND user_id = $2 AND requester = $3 AND status = 'matched'`,
		req.RequestID, userID, deviceID).Scan(&expectedHash)
	if err != nil {
		http.Error(w, "request not found or not matched", http.StatusNotFound)
		return
	}

	if req.Hash != expectedHash {
		// Hash mismatch — notify source to re-upload, keep status as matched
		h.hub.Broadcast(userID, map[string]any{
			"type": "transfer:failed",
			"data": map[string]any{
				"request_id": req.RequestID,
				"reason":     "hash mismatch — please re-upload the correct file",
				"target":     "source",
			},
		})
		writeJSON(w, http.StatusConflict, map[string]string{"error": "hash_mismatch", "message": "file hash does not match, notified source to retry"})
		return
	}

	_, err = h.pool.Exec(r.Context(),
		"UPDATE requests SET status = 'completed' WHERE id = $1", req.RequestID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	h.hub.UnregisterTransfer(req.RequestID)
	h.notifyCatalogUpdate(userID)

	w.WriteHeader(http.StatusOK)
}

func (h *Handler) ResetTransfer(w http.ResponseWriter, r *http.Request, userID string) {
	var req struct {
		RequestID string `json:"request_id"`
	}
	if err := readJSON(r, &req); err != nil || req.RequestID == "" {
		http.Error(w, "request_id is required", http.StatusBadRequest)
		return
	}

	tag, err := h.pool.Exec(r.Context(), `
		UPDATE requests SET status = 'pending'
		WHERE id = $1 AND user_id = $2 AND status = 'matched'`,
		req.RequestID, userID)
	if err != nil || tag.RowsAffected() == 0 {
		http.Error(w, "request not found or not matched", http.StatusNotFound)
		return
	}

	h.hub.UnregisterTransfer(req.RequestID)
	h.notifyCatalogUpdate(userID)
	w.WriteHeader(http.StatusOK)
}
