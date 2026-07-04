package handler

import (
	"encoding/json"
	"net/http"

	"infltry/server/internal/auth"
	"infltry/server/internal/ws"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	pool *pgxpool.Pool
	auth *auth.Verifier
	hub  *ws.Hub
}

func New(pool *pgxpool.Pool, auth *auth.Verifier, hub *ws.Hub) *Handler {
	return &Handler{pool: pool, auth: auth, hub: hub}
}

func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/devices", h.authenticated(h.CreateDevice))
	mux.HandleFunc("GET /api/devices", h.authenticated(h.ListDevices))
	mux.HandleFunc("PATCH /api/devices/{id}", h.authenticated(h.UpdateDevice))
	mux.HandleFunc("DELETE /api/devices/{id}", h.authenticated(h.DeleteDevice))

	mux.HandleFunc("POST /api/folders", h.authenticated(h.CreateFolder))
	mux.HandleFunc("GET /api/folders", h.authenticated(h.ListFolders))
	mux.HandleFunc("PATCH /api/folders/{id}", h.authenticated(h.UpdateFolder))
	mux.HandleFunc("DELETE /api/folders/{id}", h.authenticated(h.DeleteFolder))

	mux.HandleFunc("POST /api/files/declare", h.authenticated(h.DeclareFile))
	mux.HandleFunc("POST /api/files/revoke", h.authenticated(h.RevokeFile))
	mux.HandleFunc("GET /api/files", h.authenticated(h.ListFiles))
	mux.HandleFunc("GET /api/files/{hash}", h.authenticated(h.GetFile))
	mux.HandleFunc("PATCH /api/files/{hash}", h.authenticated(h.UpdateFile))

	mux.HandleFunc("GET /api/trash", h.authenticated(h.ListTrash))
	mux.HandleFunc("POST /api/trash/restore", h.authenticated(h.RestoreTrash))
	mux.HandleFunc("POST /api/trash/delete", h.authenticated(h.DeleteTrash))

	mux.HandleFunc("POST /api/requests", h.authenticated(h.CreateRequest))
	mux.HandleFunc("GET /api/requests", h.authenticated(h.ListRequests))
	mux.HandleFunc("DELETE /api/requests/{id}", h.authenticated(h.DeleteRequest))

	mux.HandleFunc("POST /api/transfers/accept", h.authenticated(h.AcceptTransfer))
	mux.HandleFunc("POST /api/transfers/complete", h.authenticated(h.CompleteTransfer))
	mux.HandleFunc("POST /api/transfers/reset", h.authenticated(h.ResetTransfer))
	mux.HandleFunc("POST /api/transfers/upload", h.authenticated(h.RelayUpload))
	mux.HandleFunc("GET /api/transfers/download", h.authenticated(h.RelayDownload))

	mux.HandleFunc("POST /api/ws/ticket", h.authenticated(h.CreateWSTicket))
	mux.HandleFunc("GET /ws", h.HandleWebSocket)
}

type authedHandler func(w http.ResponseWriter, r *http.Request, userID string)

func (h *Handler) authenticated(next authedHandler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, err := h.auth.Authenticate(r)
		if err != nil {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		next(w, r, userID)
	}
}

func (h *Handler) notifyCatalogUpdate(userID string) {
	h.hub.Broadcast(userID, map[string]any{"type": "catalog:updated"})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func readJSON(r *http.Request, v any) error {
	defer r.Body.Close()
	return json.NewDecoder(r.Body).Decode(v)
}
