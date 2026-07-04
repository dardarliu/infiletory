package handler

import (
	"net/http"
	"time"
)

func (h *Handler) ListTrash(w http.ResponseWriter, r *http.Request, userID string) {
	rows, err := h.pool.Query(r.Context(), `
		SELECT f.hash, f.name, f.size, f.folder_id,
		       s.device_id, d.name, s.revoked_at, s.expires_at
		FROM files f
		JOIN sources s ON s.hash = f.hash AND s.user_id = f.user_id
		JOIN devices d ON d.id = s.device_id
		WHERE f.user_id = $1 AND s.revoked_at IS NOT NULL
		ORDER BY f.name, s.revoked_at`, userID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	type TrashSource struct {
		DeviceID   string    `json:"device_id"`
		DeviceName string    `json:"device_name"`
		RevokedAt  time.Time `json:"revoked_at"`
		ExpiresAt  time.Time `json:"expires_at"`
	}
	type TrashFile struct {
		Hash     string        `json:"hash"`
		Name     string        `json:"name"`
		Size     int64         `json:"size"`
		FolderID *string       `json:"folder_id"`
		Sources  []TrashSource `json:"sources"`
	}

	fileMap := map[string]*TrashFile{}
	var order []string

	for rows.Next() {
		var hash, name, deviceID, deviceName string
		var size int64
		var folderID *string
		var revokedAt, expiresAt time.Time

		if err := rows.Scan(&hash, &name, &size, &folderID, &deviceID, &deviceName, &revokedAt, &expiresAt); err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}

		if _, ok := fileMap[hash]; !ok {
			fileMap[hash] = &TrashFile{Hash: hash, Name: name, Size: size, FolderID: folderID, Sources: []TrashSource{}}
			order = append(order, hash)
		}
		fileMap[hash].Sources = append(fileMap[hash].Sources, TrashSource{
			DeviceID: deviceID, DeviceName: deviceName, RevokedAt: revokedAt, ExpiresAt: expiresAt,
		})
	}

	result := make([]TrashFile, 0, len(order))
	for _, hash := range order {
		result = append(result, *fileMap[hash])
	}

	writeJSON(w, http.StatusOK, result)
}

func (h *Handler) RestoreTrash(w http.ResponseWriter, r *http.Request, userID string) {
	var req struct {
		Hash     string  `json:"hash"`
		DeviceID *string `json:"device_id"`
	}
	if err := readJSON(r, &req); err != nil || req.Hash == "" {
		http.Error(w, "hash is required", http.StatusBadRequest)
		return
	}

	if req.DeviceID != nil {
		_, err := h.pool.Exec(r.Context(), `
			UPDATE sources SET revoked_at = NULL, expires_at = NULL
			WHERE hash = $1 AND user_id = $2 AND device_id = $3 AND revoked_at IS NOT NULL`,
			req.Hash, userID, *req.DeviceID)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
	} else {
		_, err := h.pool.Exec(r.Context(), `
			UPDATE sources SET revoked_at = NULL, expires_at = NULL
			WHERE hash = $1 AND user_id = $2 AND revoked_at IS NOT NULL`,
			req.Hash, userID)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
	}

	h.notifyCatalogUpdate(userID)
	h.respondFileWithSources(w, r, userID, req.Hash)
}

func (h *Handler) DeleteTrash(w http.ResponseWriter, r *http.Request, userID string) {
	var req struct {
		Hash     string  `json:"hash"`
		DeviceID *string `json:"device_id"`
	}
	if err := readJSON(r, &req); err != nil || req.Hash == "" {
		http.Error(w, "hash is required", http.StatusBadRequest)
		return
	}

	if req.DeviceID != nil {
		// Delete specific revoked source
		h.pool.Exec(r.Context(), `
			DELETE FROM sources WHERE hash = $1 AND user_id = $2 AND device_id = $3 AND revoked_at IS NOT NULL`,
			req.Hash, userID, *req.DeviceID)
	} else {
		// Delete all revoked sources for this file
		h.pool.Exec(r.Context(), `
			DELETE FROM sources WHERE hash = $1 AND user_id = $2 AND revoked_at IS NOT NULL`,
			req.Hash, userID)
	}

	// If no sources remain at all, delete the file
	var remaining int
	h.pool.QueryRow(r.Context(),
		"SELECT COUNT(*) FROM sources WHERE hash = $1 AND user_id = $2",
		req.Hash, userID).Scan(&remaining)
	if remaining == 0 {
		h.pool.Exec(r.Context(),
			"DELETE FROM files WHERE hash = $1 AND user_id = $2", req.Hash, userID)
	}

	h.notifyCatalogUpdate(userID)
	w.WriteHeader(http.StatusNoContent)
}
