package handler

import (
	"fmt"
	"net/http"
	"regexp"
	"time"
)

var hashRegex = regexp.MustCompile(`^[a-f0-9]{64}$`)

type File struct {
	Hash       string       `json:"hash"`
	Name       string       `json:"name"`
	Size       int64        `json:"size"`
	FolderID   *string      `json:"folder_id"`
	DeclaredAt time.Time    `json:"declared_at,omitempty"`
	IsSource   bool         `json:"is_source,omitempty"`
	Sources    []FileSource `json:"sources,omitempty"`
}

type FileSource struct {
	DeviceID   string     `json:"device_id"`
	DeviceName string     `json:"device_name"`
	Online     bool       `json:"online,omitempty"`
	RevokedAt  *time.Time `json:"revoked_at,omitempty"`
	ExpiresAt  *time.Time `json:"expires_at,omitempty"`
}

func (h *Handler) DeclareFile(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	if deviceID == "" {
		http.Error(w, "X-Device-ID header required", http.StatusBadRequest)
		return
	}

	var req struct {
		Hash     string  `json:"hash"`
		Size     int64   `json:"size"`
		Name     string  `json:"name"`
		FolderID *string `json:"folder_id"`
	}
	if err := readJSON(r, &req); err != nil {
		http.Error(w, "invalid request", http.StatusBadRequest)
		return
	}
	if !hashRegex.MatchString(req.Hash) {
		http.Error(w, "hash must be 64 hex characters", http.StatusBadRequest)
		return
	}
	if req.Name == "" || len(req.Name) > 255 {
		http.Error(w, "name must be 1-255 characters", http.StatusBadRequest)
		return
	}

	// Verify device belongs to user
	var exists bool
	err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM devices WHERE id = $1 AND user_id = $2)",
		deviceID, userID).Scan(&exists)
	if err != nil || !exists {
		http.Error(w, "device not found", http.StatusBadRequest)
		return
	}

	// Check file limit
	var fileCount int
	err = h.pool.QueryRow(r.Context(),
		"SELECT COUNT(*) FROM files WHERE user_id = $1", userID).Scan(&fileCount)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	// Upsert file
	_, err = h.pool.Exec(r.Context(), `
		INSERT INTO files (hash, user_id, size, name, folder_id)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (hash, user_id) DO NOTHING`,
		req.Hash, userID, req.Size, req.Name, req.FolderID)
	if err != nil {
		if fileCount >= 10000 {
			http.Error(w, "maximum 10000 files", http.StatusConflict)
			return
		}
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	// Upsert source (restore if revoked)
	_, err = h.pool.Exec(r.Context(), `
		INSERT INTO sources (hash, user_id, device_id)
		VALUES ($1, $2, $3)
		ON CONFLICT (hash, device_id) DO UPDATE SET revoked_at = NULL, expires_at = NULL`,
		req.Hash, userID, deviceID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	h.notifyCatalogUpdate(userID)
	h.respondFileWithSources(w, r, userID, req.Hash)
}

func (h *Handler) RevokeFile(w http.ResponseWriter, r *http.Request, userID string) {
	var req struct {
		Hash     string  `json:"hash"`
		DeviceID *string `json:"device_id"`
	}
	if err := readJSON(r, &req); err != nil || req.Hash == "" {
		http.Error(w, "hash is required", http.StatusBadRequest)
		return
	}

	now := time.Now()
	expiresAt := now.Add(7 * 24 * time.Hour)

	if req.DeviceID != nil {
		_, err := h.pool.Exec(r.Context(), `
			UPDATE sources SET revoked_at = $1, expires_at = $2
			WHERE hash = $3 AND user_id = $4 AND device_id = $5 AND revoked_at IS NULL`,
			now, expiresAt, req.Hash, userID, *req.DeviceID)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
	} else {
		_, err := h.pool.Exec(r.Context(), `
			UPDATE sources SET revoked_at = $1, expires_at = $2
			WHERE hash = $3 AND user_id = $4 AND revoked_at IS NULL`,
			now, expiresAt, req.Hash, userID)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
	}

	// Cancel pending requests if no active sources remain
	var activeCount int
	h.pool.QueryRow(r.Context(),
		"SELECT COUNT(*) FROM sources WHERE hash = $1 AND user_id = $2 AND revoked_at IS NULL",
		req.Hash, userID).Scan(&activeCount)

	if activeCount == 0 {
		h.pool.Exec(r.Context(), `
			UPDATE requests SET status = 'failed'
			WHERE hash = $1 AND user_id = $2 AND status = 'pending'`,
			req.Hash, userID)
	}

	h.notifyCatalogUpdate(userID)
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) ListFiles(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	folderID := r.URL.Query().Get("folder_id")
	search := r.URL.Query().Get("search")

	var query string
	var args []any
	argIdx := 2 // $1 = userID, $2 = deviceID

	baseSelect := `
		SELECT f.hash, f.name, f.size, f.folder_id, f.declared_at,
			EXISTS(SELECT 1 FROM sources s2 WHERE s2.hash = f.hash AND s2.user_id = f.user_id AND s2.device_id = $2 AND s2.revoked_at IS NULL) AS is_source
		FROM files f
		WHERE f.user_id = $1
		AND EXISTS (SELECT 1 FROM sources s WHERE s.hash = f.hash AND s.user_id = f.user_id AND s.revoked_at IS NULL)`

	if search != "" {
		argIdx++
		query = baseSelect + ` AND f.name ILIKE '%' || $` + fmt.Sprintf("%d", argIdx) + ` || '%' ORDER BY f.name`
		args = []any{userID, deviceID, search}
	} else if folderID == "root" {
		query = baseSelect + ` AND f.folder_id IS NULL ORDER BY f.name`
		args = []any{userID, deviceID}
	} else if folderID != "" {
		argIdx++
		query = baseSelect + ` AND f.folder_id = $` + fmt.Sprintf("%d", argIdx) + ` ORDER BY f.name`
		args = []any{userID, deviceID, folderID}
	} else {
		query = baseSelect + ` ORDER BY f.name`
		args = []any{userID, deviceID}
	}

	rows, err := h.pool.Query(r.Context(), query, args...)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	files := []File{}
	for rows.Next() {
		var f File
		if err := rows.Scan(&f.Hash, &f.Name, &f.Size, &f.FolderID, &f.DeclaredAt, &f.IsSource); err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		files = append(files, f)
	}

	writeJSON(w, http.StatusOK, files)
}

func (h *Handler) GetFile(w http.ResponseWriter, r *http.Request, userID string) {
	hash := r.PathValue("hash")
	h.respondFileWithSources(w, r, userID, hash)
}

func (h *Handler) UpdateFile(w http.ResponseWriter, r *http.Request, userID string) {
	hash := r.PathValue("hash")

	var req struct {
		Name     *string `json:"name"`
		FolderID *string `json:"folder_id"`
	}
	if err := readJSON(r, &req); err != nil {
		http.Error(w, "invalid request", http.StatusBadRequest)
		return
	}

	if req.Name != nil {
		if *req.Name == "" || len(*req.Name) > 255 {
			http.Error(w, "name must be 1-255 characters", http.StatusBadRequest)
			return
		}
		_, err := h.pool.Exec(r.Context(),
			"UPDATE files SET name = $1 WHERE hash = $2 AND user_id = $3",
			*req.Name, hash, userID)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
	}
	if req.FolderID != nil {
		_, err := h.pool.Exec(r.Context(),
			"UPDATE files SET folder_id = $1 WHERE hash = $2 AND user_id = $3",
			*req.FolderID, hash, userID)
		if err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
	}

	var f File
	err := h.pool.QueryRow(r.Context(),
		"SELECT hash, name, size, folder_id FROM files WHERE hash = $1 AND user_id = $2",
		hash, userID).Scan(&f.Hash, &f.Name, &f.Size, &f.FolderID)
	if err != nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}

	writeJSON(w, http.StatusOK, f)
}

func (h *Handler) respondFileWithSources(w http.ResponseWriter, r *http.Request, userID string, hash string) {
	var f File
	err := h.pool.QueryRow(r.Context(),
		"SELECT hash, name, size, folder_id, declared_at FROM files WHERE hash = $1 AND user_id = $2",
		hash, userID).Scan(&f.Hash, &f.Name, &f.Size, &f.FolderID, &f.DeclaredAt)
	if err != nil {
		http.Error(w, "file not found", http.StatusNotFound)
		return
	}

	rows, err := h.pool.Query(r.Context(), `
		SELECT s.device_id, d.name, s.revoked_at
		FROM sources s JOIN devices d ON s.device_id = d.id
		WHERE s.hash = $1 AND s.user_id = $2
		ORDER BY s.declared_at`, hash, userID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	f.Sources = []FileSource{}
	for rows.Next() {
		var src FileSource
		if err := rows.Scan(&src.DeviceID, &src.DeviceName, &src.RevokedAt); err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		src.Online = h.hub.IsOnline(src.DeviceID)
		f.Sources = append(f.Sources, src)
	}

	writeJSON(w, http.StatusOK, f)
}
