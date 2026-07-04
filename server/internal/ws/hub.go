package ws

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

type client struct {
	conn     *websocket.Conn
	userID   string
	deviceID string
	send     chan []byte
}

type transferPeers struct {
	SourceDevice    string
	RequesterDevice string
}

type Hub struct {
	mu        sync.RWMutex
	clients   map[string]*client // deviceID → client
	transfers map[string]*transferPeers // requestID → peers
}

func NewHub() *Hub {
	return &Hub{
		clients:   make(map[string]*client),
		transfers: make(map[string]*transferPeers),
	}
}

func (h *Hub) RegisterTransfer(requestID, sourceDevice, requesterDevice string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.transfers[requestID] = &transferPeers{
		SourceDevice:    sourceDevice,
		RequesterDevice: requesterDevice,
	}
}

func (h *Hub) UnregisterTransfer(requestID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.transfers, requestID)
}

func (h *Hub) Run(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			h.mu.RLock()
			for _, c := range h.clients {
				c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
				if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
					go h.remove(c)
				}
			}
			h.mu.RUnlock()
		}
	}
}

func (h *Hub) Disconnect(deviceID string) {
	h.mu.RLock()
	c, ok := h.clients[deviceID]
	h.mu.RUnlock()
	if ok {
		c.conn.Close()
	}
}

func (h *Hub) IsOnline(deviceID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	_, ok := h.clients[deviceID]
	return ok
}

func (h *Hub) Send(deviceID string, msg any) {
	h.mu.RLock()
	c, ok := h.clients[deviceID]
	h.mu.RUnlock()
	if !ok {
		return
	}

	data, err := json.Marshal(msg)
	if err != nil {
		return
	}

	select {
	case c.send <- data:
	default:
		go h.remove(c)
	}
}

func (h *Hub) Broadcast(userID string, msg any) {
	data, err := json.Marshal(msg)
	if err != nil {
		return
	}

	h.mu.RLock()
	defer h.mu.RUnlock()

	for _, c := range h.clients {
		if c.userID == userID {
			select {
			case c.send <- data:
			default:
			}
		}
	}
}

func (h *Hub) Upgrade(w http.ResponseWriter, r *http.Request, userID, deviceID string) {
	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("ws upgrade: %v", err)
		return
	}

	c := &client{
		conn:     conn,
		userID:   userID,
		deviceID: deviceID,
		send:     make(chan []byte, 64),
	}

	h.mu.Lock()
	if old, exists := h.clients[deviceID]; exists {
		old.conn.Close()
	}
	h.clients[deviceID] = c
	h.mu.Unlock()

	h.broadcastPresence(userID, deviceID, true)

	go h.writePump(c)
	go h.readPump(c)
}

func (h *Hub) writePump(c *client) {
	defer c.conn.Close()
	for msg := range c.send {
		c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
		if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
			return
		}
	}
}

func (h *Hub) readPump(c *client) {
	defer func() {
		h.remove(c)
		c.conn.Close()
	}()

	c.conn.SetReadDeadline(time.Now().Add(60 * time.Second))
	c.conn.SetPongHandler(func(string) error {
		c.conn.SetReadDeadline(time.Now().Add(60 * time.Second))
		return nil
	})

	for {
		_, msg, err := c.conn.ReadMessage()
		if err != nil {
			return
		}
		h.handleMessage(c, msg)
	}
}

func (h *Hub) handleMessage(c *client, raw []byte) {
	var msg struct {
		Type string          `json:"type"`
		Data json.RawMessage `json:"data"`
	}
	if err := json.Unmarshal(raw, &msg); err != nil {
		return
	}

	switch msg.Type {
	case "ping":
		// No-op, pong is handled at protocol level
	case "signal:offer", "signal:answer", "signal:ice":
		var data struct {
			RequestID string `json:"request_id"`
		}
		json.Unmarshal(msg.Data, &data)
		h.forwardSignal(c, msg.Type, data.RequestID, raw)
	case "relay:request":
		var data struct {
			RequestID string `json:"request_id"`
		}
		if err := json.Unmarshal(msg.Data, &data); err != nil || data.RequestID == "" {
			return
		}
		h.mu.RLock()
		peers, ok := h.transfers[data.RequestID]
		h.mu.RUnlock()
		if !ok {
			return
		}
		relayMsg, _ := json.Marshal(map[string]any{
			"type": "relay:start",
			"data": map[string]any{
				"request_id": data.RequestID,
			},
		})
		h.mu.RLock()
		if sc, ok := h.clients[peers.SourceDevice]; ok {
			select {
			case sc.send <- relayMsg:
			default:
			}
		}
		if rc, ok := h.clients[peers.RequesterDevice]; ok {
			select {
			case rc.send <- relayMsg:
			default:
			}
		}
		h.mu.RUnlock()
	}
}

func (h *Hub) forwardSignal(from *client, msgType, requestID string, raw []byte) {
	h.mu.RLock()
	defer h.mu.RUnlock()

	// Look up the transfer registry for targeted forwarding
	if peers, ok := h.transfers[requestID]; ok {
		var targetDeviceID string
		if from.deviceID == peers.SourceDevice {
			targetDeviceID = peers.RequesterDevice
		} else if from.deviceID == peers.RequesterDevice {
			targetDeviceID = peers.SourceDevice
		}
		if targetDeviceID != "" {
			if c, ok := h.clients[targetDeviceID]; ok {
				select {
				case c.send <- raw:
				default:
				}
			}
			return
		}
	}

	// Fallback: broadcast to all other devices of the same user
	for _, c := range h.clients {
		if c.userID == from.userID && c.deviceID != from.deviceID {
			select {
			case c.send <- raw:
			default:
			}
		}
	}
}

func (h *Hub) remove(c *client) {
	h.mu.Lock()
	if current, ok := h.clients[c.deviceID]; ok && current == c {
		delete(h.clients, c.deviceID)
		close(c.send)
		h.mu.Unlock()
		h.broadcastPresence(c.userID, c.deviceID, false)
	} else {
		h.mu.Unlock()
	}
}

func (h *Hub) broadcastPresence(userID, deviceID string, online bool) {
	msgType := "device:offline"
	if online {
		msgType = "device:online"
	}

	msg, _ := json.Marshal(map[string]any{
		"type": msgType,
		"data": map[string]any{
			"device_id": deviceID,
		},
	})

	h.mu.RLock()
	defer h.mu.RUnlock()

	for _, c := range h.clients {
		if c.userID == userID && c.deviceID != deviceID {
			select {
			case c.send <- msg:
			default:
			}
		}
	}
}
