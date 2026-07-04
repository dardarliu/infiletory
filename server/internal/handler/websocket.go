package handler

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"sync"
	"time"
)

type wsTicket struct {
	userID   string
	deviceID string
	expires  time.Time
}

var (
	tickets   = map[string]wsTicket{}
	ticketsMu sync.Mutex
)

func (h *Handler) CreateWSTicket(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	if deviceID == "" {
		http.Error(w, "X-Device-ID header required", http.StatusBadRequest)
		return
	}

	b := make([]byte, 32)
	rand.Read(b)
	ticket := hex.EncodeToString(b)

	ticketsMu.Lock()
	tickets[ticket] = wsTicket{
		userID:   userID,
		deviceID: deviceID,
		expires:  time.Now().Add(30 * time.Second),
	}
	ticketsMu.Unlock()

	writeJSON(w, http.StatusOK, map[string]any{
		"ticket":     ticket,
		"expires_in": 30,
	})
}

func consumeTicket(ticket string) (userID, deviceID string, ok bool) {
	ticketsMu.Lock()
	defer ticketsMu.Unlock()

	t, exists := tickets[ticket]
	if !exists || time.Now().After(t.expires) {
		delete(tickets, ticket)
		return "", "", false
	}
	delete(tickets, ticket)
	return t.userID, t.deviceID, true
}

func (h *Handler) HandleWebSocket(w http.ResponseWriter, r *http.Request) {
	ticket := r.URL.Query().Get("ticket")
	deviceID := r.URL.Query().Get("device")

	userID, ticketDevice, ok := consumeTicket(ticket)
	if !ok || ticketDevice != deviceID {
		http.Error(w, "invalid or expired ticket", http.StatusUnauthorized)
		return
	}

	h.hub.Upgrade(w, r, userID, deviceID)
}
