package handler

import (
	"net/http"
	"time"
)

type Device struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
	Online    bool      `json:"online,omitempty"`
}

func (h *Handler) CreateDevice(w http.ResponseWriter, r *http.Request, userID string) {
	var req struct {
		Name string `json:"name"`
	}
	if err := readJSON(r, &req); err != nil || req.Name == "" {
		http.Error(w, "name is required", http.StatusBadRequest)
		return
	}

	var count int
	err := h.pool.QueryRow(r.Context(),
		"SELECT COUNT(*) FROM devices WHERE user_id = $1", userID).Scan(&count)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	if count >= 10 {
		http.Error(w, "maximum 10 devices", http.StatusConflict)
		return
	}

	var d Device
	err = h.pool.QueryRow(r.Context(),
		"INSERT INTO devices (user_id, name) VALUES ($1, $2) RETURNING id, name, created_at",
		userID, req.Name).Scan(&d.ID, &d.Name, &d.CreatedAt)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}

	writeJSON(w, http.StatusCreated, d)
}

func (h *Handler) ListDevices(w http.ResponseWriter, r *http.Request, userID string) {
	rows, err := h.pool.Query(r.Context(),
		"SELECT id, name, created_at FROM devices WHERE user_id = $1 ORDER BY created_at", userID)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	defer rows.Close()

	devices := []Device{}
	for rows.Next() {
		var d Device
		if err := rows.Scan(&d.ID, &d.Name, &d.CreatedAt); err != nil {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		d.Online = h.hub.IsOnline(d.ID)
		devices = append(devices, d)
	}

	writeJSON(w, http.StatusOK, devices)
}

func (h *Handler) DeleteDevice(w http.ResponseWriter, r *http.Request, userID string) {
	id := r.PathValue("id")

	// Verify device belongs to user
	var exists bool
	err := h.pool.QueryRow(r.Context(),
		"SELECT EXISTS(SELECT 1 FROM devices WHERE id = $1 AND user_id = $2)",
		id, userID).Scan(&exists)
	if err != nil || !exists {
		http.Error(w, "device not found", http.StatusNotFound)
		return
	}

	// Delete sources from this device
	h.pool.Exec(r.Context(),
		"DELETE FROM sources WHERE device_id = $1 AND user_id = $2", id, userID)

	// Delete requests from this device
	h.pool.Exec(r.Context(),
		"DELETE FROM requests WHERE requester = $1 AND user_id = $2", id, userID)

	// Delete the device
	h.pool.Exec(r.Context(), "DELETE FROM devices WHERE id = $1 AND user_id = $2", id, userID)

	// Close WebSocket if connected
	h.hub.Disconnect(id)

	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) UpdateDevice(w http.ResponseWriter, r *http.Request, userID string) {
	id := r.PathValue("id")

	var req struct {
		Name string `json:"name"`
	}
	if err := readJSON(r, &req); err != nil || req.Name == "" {
		http.Error(w, "name is required", http.StatusBadRequest)
		return
	}

	var d Device
	err := h.pool.QueryRow(r.Context(),
		"UPDATE devices SET name = $1 WHERE id = $2 AND user_id = $3 RETURNING id, name",
		req.Name, id, userID).Scan(&d.ID, &d.Name)
	if err != nil {
		http.Error(w, "device not found", http.StatusNotFound)
		return
	}

	writeJSON(w, http.StatusOK, d)
}
