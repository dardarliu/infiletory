package handler

import (
	"io"
	"net/http"
	"sync"
	"time"
)

type relayPipe struct {
	pr    *io.PipeReader
	pw    *io.PipeWriter
	ready chan struct{} // closed when upload starts writing
}

var (
	relayPipes   = map[string]*relayPipe{}
	relayPipesMu sync.Mutex
)

func getOrCreatePipe(requestID string) *relayPipe {
	relayPipesMu.Lock()
	defer relayPipesMu.Unlock()
	if p, ok := relayPipes[requestID]; ok {
		return p
	}
	pr, pw := io.Pipe()
	p := &relayPipe{pr: pr, pw: pw, ready: make(chan struct{})}
	relayPipes[requestID] = p
	return p
}

func removePipe(requestID string) {
	relayPipesMu.Lock()
	defer relayPipesMu.Unlock()
	delete(relayPipes, requestID)
}

func (h *Handler) RelayUpload(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	if deviceID == "" {
		http.Error(w, "X-Device-ID header required", http.StatusBadRequest)
		return
	}

	requestID := r.URL.Query().Get("request_id")
	if requestID == "" {
		http.Error(w, "request_id query param required", http.StatusBadRequest)
		return
	}

	var hash string
	err := h.pool.QueryRow(r.Context(), `
		SELECT r.hash FROM requests r
		WHERE r.id = $1 AND r.user_id = $2 AND r.status = 'matched'`,
		requestID, userID).Scan(&hash)
	if err != nil {
		http.Error(w, "request not found or not in matched status", http.StatusNotFound)
		return
	}

	var isSource bool
	h.pool.QueryRow(r.Context(), `
		SELECT EXISTS(SELECT 1 FROM sources WHERE hash = $1 AND user_id = $2 AND device_id = $3 AND revoked_at IS NULL)`,
		hash, userID, deviceID).Scan(&isSource)
	if !isSource {
		http.Error(w, "device is not a source for this transfer", http.StatusForbidden)
		return
	}

	pipe := getOrCreatePipe(requestID)

	// Signal that upload is ready
	select {
	case <-pipe.ready:
	default:
		close(pipe.ready)
	}

	_, err = io.Copy(pipe.pw, r.Body)
	pipe.pw.Close()
	if err != nil {
		return
	}
}

func (h *Handler) RelayDownload(w http.ResponseWriter, r *http.Request, userID string) {
	deviceID := r.Header.Get("X-Device-ID")
	if deviceID == "" {
		http.Error(w, "X-Device-ID header required", http.StatusBadRequest)
		return
	}

	requestID := r.URL.Query().Get("request_id")
	if requestID == "" {
		http.Error(w, "request_id query param required", http.StatusBadRequest)
		return
	}

	var exists bool
	err := h.pool.QueryRow(r.Context(), `
		SELECT EXISTS(
			SELECT 1 FROM requests
			WHERE id = $1 AND user_id = $2 AND requester = $3 AND status = 'matched'
		)`, requestID, userID, deviceID).Scan(&exists)
	if err != nil || !exists {
		http.Error(w, "request not found or device is not the requester", http.StatusForbidden)
		return
	}

	pipe := getOrCreatePipe(requestID)

	// Wait for upload to start (with timeout)
	select {
	case <-pipe.ready:
	case <-time.After(60 * time.Second):
		http.Error(w, "upload did not start in time", http.StatusGatewayTimeout)
		removePipe(requestID)
		return
	case <-r.Context().Done():
		removePipe(requestID)
		return
	}

	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Transfer-Encoding", "chunked")

	flusher, _ := w.(http.Flusher)
	buf := make([]byte, 64*1024)

	for {
		n, err := pipe.pr.Read(buf)
		if n > 0 {
			w.Write(buf[:n])
			if flusher != nil {
				flusher.Flush()
			}
		}
		if err != nil {
			break
		}
	}

	pipe.pr.Close()
	removePipe(requestID)
}
