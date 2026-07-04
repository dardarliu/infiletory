package handler

import (
	"net/http"
	"time"
)

type Folder struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	ParentID  *string   `json:"parent_id"`
	CreatedAt time.Time `json:"created_at,omitempty"`
}

func (h *Handler) CreateFolder(w http.ResponseWriter, r *http.Request, userID string) {
	var req struct {
		Name     string  `json:"name"`
		ParentID *string `json:"parent_id"`
	}
	if err := readJSON(r, &req); err != nil || req.Name == "" {
		http.Error(w, "name is required", http.StatusBadRequest)
		return
	}

	var count int
	err := h.pool.QueryRow(r.Context(),
		"SELECT COUNT(*) FROM folders WHERE user_id = $1", userID).Scan(&count)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if count >= 500 {
		http.Error(w, "maximum 500 folders", http.StatusConflict)
		return
	}

	if req.ParentID != nil {
		depth, err := h.folderDepth(r, userID, *req.ParentID)
		if err != nil {
			http.Error(w, "parent folder not found", http.StatusBadRequest)
			return
		}
		if depth >= 19 {
			http.Error(w, "maximum folder depth is 20", http.StatusConflict)
			return
		}
	}

	var f Folder
	err = h.pool.QueryRow(r.Context(),
		"INSERT INTO folders (user_id, parent_id, name) VALUES ($1, $2, $3) RETURNING id, name, parent_id, created_at",
		userID, req.ParentID, req.Name).Scan(&f.ID, &f.Name, &f.ParentID, &f.CreatedAt)
	if err != nil {
		http.Error(w, "folder name already exists in this location", http.StatusConflict)
		return
	}

	h.notifyCatalogUpdate(userID)
	writeJSON(w, http.StatusCreated, f)
}

func (h *Handler) ListFolders(w http.ResponseWriter, r *http.Request, userID string) {
	rows, err := h.pool.Query(r.Context(),
		"SELECT id, name, parent_id, created_at FROM folders WHERE user_id = $1 ORDER BY name", userID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	folders := []Folder{}
	for rows.Next() {
		var f Folder
		if err := rows.Scan(&f.ID, &f.Name, &f.ParentID, &f.CreatedAt); err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		folders = append(folders, f)
	}

	writeJSON(w, http.StatusOK, folders)
}

func (h *Handler) UpdateFolder(w http.ResponseWriter, r *http.Request, userID string) {
	id := r.PathValue("id")

	var req struct {
		Name     *string `json:"name"`
		ParentID *string `json:"parent_id"`
	}
	if err := readJSON(r, &req); err != nil {
		http.Error(w, "invalid request", http.StatusBadRequest)
		return
	}

	if req.Name != nil {
		_, err := h.pool.Exec(r.Context(),
			"UPDATE folders SET name = $1 WHERE id = $2 AND user_id = $3",
			*req.Name, id, userID)
		if err != nil {
			http.Error(w, "update failed", http.StatusConflict)
			return
		}
	}
	if req.ParentID != nil {
		_, err := h.pool.Exec(r.Context(),
			"UPDATE folders SET parent_id = $1 WHERE id = $2 AND user_id = $3",
			*req.ParentID, id, userID)
		if err != nil {
			http.Error(w, "update failed", http.StatusConflict)
			return
		}
	}

	var f Folder
	err := h.pool.QueryRow(r.Context(),
		"SELECT id, name, parent_id FROM folders WHERE id = $1 AND user_id = $2",
		id, userID).Scan(&f.ID, &f.Name, &f.ParentID)
	if err != nil {
		http.Error(w, "folder not found", http.StatusNotFound)
		return
	}

	h.notifyCatalogUpdate(userID)
	writeJSON(w, http.StatusOK, f)
}

func (h *Handler) DeleteFolder(w http.ResponseWriter, r *http.Request, userID string) {
	id := r.PathValue("id")

	var parentID *string
	err := h.pool.QueryRow(r.Context(),
		"SELECT parent_id FROM folders WHERE id = $1 AND user_id = $2",
		id, userID).Scan(&parentID)
	if err != nil {
		http.Error(w, "folder not found", http.StatusNotFound)
		return
	}

	// Move child folders to parent
	_, err = h.pool.Exec(r.Context(),
		"UPDATE folders SET parent_id = $1 WHERE parent_id = $2 AND user_id = $3",
		parentID, id, userID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	// Move files to parent
	_, err = h.pool.Exec(r.Context(),
		"UPDATE files SET folder_id = $1 WHERE folder_id = $2 AND user_id = $3",
		parentID, id, userID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	_, err = h.pool.Exec(r.Context(),
		"DELETE FROM folders WHERE id = $1 AND user_id = $2", id, userID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	h.notifyCatalogUpdate(userID)
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) folderDepth(r *http.Request, userID string, folderID string) (int, error) {
	var depth int
	err := h.pool.QueryRow(r.Context(), `
		WITH RECURSIVE ancestors AS (
			SELECT id, parent_id, 1 AS depth FROM folders WHERE id = $1 AND user_id = $2
			UNION ALL
			SELECT f.id, f.parent_id, a.depth + 1
			FROM folders f JOIN ancestors a ON f.id = a.parent_id
		)
		SELECT COALESCE(MAX(depth), 0) FROM ancestors
	`, folderID, userID).Scan(&depth)
	return depth, err
}
