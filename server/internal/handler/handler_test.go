package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"infltry/server/internal/ws"

	"github.com/jackc/pgx/v5/pgxpool"
)

func setupTestHandler(t *testing.T) (*Handler, *pgxpool.Pool) {
	t.Helper()
	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		t.Skip("DATABASE_URL not set, skipping integration test")
	}
	pool, err := pgxpool.New(context.Background(), dbURL)
	if err != nil {
		t.Skipf("cannot connect to test db: %v", err)
	}
	hub := ws.NewHub()
	h := New(pool, nil, hub)
	return h, pool
}

func TestCreateDevice(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()

	body, _ := json.Marshal(map[string]string{"name": "Test Device"})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()

	h.CreateDevice(w, req, "test-user-handler-test")

	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", w.Code, w.Body.String())
	}

	var resp Device
	json.NewDecoder(w.Body).Decode(&resp)
	if resp.Name != "Test Device" {
		t.Fatalf("expected name 'Test Device', got '%s'", resp.Name)
	}

	// Cleanup
	pool.Exec(context.Background(), "DELETE FROM devices WHERE user_id = 'test-user-handler-test'")
}

func TestCreateDeviceLimit(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM devices WHERE user_id = 'test-user-limit'")

	// Create 10 devices
	for i := 0; i < 10; i++ {
		body, _ := json.Marshal(map[string]string{"name": "dev"})
		req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		h.CreateDevice(w, req, "test-user-limit")
		if w.Code != http.StatusCreated {
			t.Fatalf("device %d: expected 201, got %d", i, w.Code)
		}
	}

	// 11th should fail
	body, _ := json.Marshal(map[string]string{"name": "overflow"})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateDevice(w, req, "test-user-limit")
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409, got %d", w.Code)
	}
}

func TestCreateDeviceNoName(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()

	body, _ := json.Marshal(map[string]string{})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateDevice(w, req, "test-user-noname")

	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", w.Code)
	}
}

func TestListDevices(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM devices WHERE user_id = 'test-user-list'")

	body, _ := json.Marshal(map[string]string{"name": "Laptop"})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateDevice(w, req, "test-user-list")

	req = httptest.NewRequest("GET", "/api/devices", nil)
	w = httptest.NewRecorder()
	h.ListDevices(w, req, "test-user-list")

	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}

	var devices []Device
	json.NewDecoder(w.Body).Decode(&devices)
	if len(devices) == 0 {
		t.Fatal("expected at least one device")
	}
}

func TestCreateFolder(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM folders WHERE user_id = 'test-user-folders'")

	body, _ := json.Marshal(map[string]any{"name": "Photos"})
	req := httptest.NewRequest("POST", "/api/folders", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateFolder(w, req, "test-user-folders")

	if w.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", w.Code, w.Body.String())
	}

	var f Folder
	json.NewDecoder(w.Body).Decode(&f)
	if f.Name != "Photos" {
		t.Fatalf("expected 'Photos', got '%s'", f.Name)
	}
}

func TestCreateFolderDuplicate(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM folders WHERE user_id = 'test-user-dup'")

	// Create parent folder first
	body, _ := json.Marshal(map[string]any{"name": "Parent"})
	req := httptest.NewRequest("POST", "/api/folders", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateFolder(w, req, "test-user-dup")
	var parent Folder
	json.NewDecoder(w.Body).Decode(&parent)

	// Create two children with same name under same parent
	for i := 0; i < 2; i++ {
		body, _ = json.Marshal(map[string]any{"name": "Same", "parent_id": parent.ID})
		req = httptest.NewRequest("POST", "/api/folders", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		w = httptest.NewRecorder()
		h.CreateFolder(w, req, "test-user-dup")
		if i == 1 && w.Code != http.StatusConflict {
			t.Fatalf("expected 409 on duplicate, got %d", w.Code)
		}
	}
}

func TestDeclareAndListFiles(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM sources WHERE user_id = 'test-user-files'")
	defer pool.Exec(context.Background(), "DELETE FROM files WHERE user_id = 'test-user-files'")
	defer pool.Exec(context.Background(), "DELETE FROM devices WHERE user_id = 'test-user-files'")

	// Create device first
	body, _ := json.Marshal(map[string]string{"name": "dev"})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateDevice(w, req, "test-user-files")
	var dev Device
	json.NewDecoder(w.Body).Decode(&dev)

	// Declare file
	body, _ = json.Marshal(map[string]any{
		"hash": "abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890",
		"size": 1024,
		"name": "test.txt",
	})
	req = httptest.NewRequest("POST", "/api/files/declare", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-ID", dev.ID)
	w = httptest.NewRecorder()
	h.DeclareFile(w, req, "test-user-files")

	if w.Code != http.StatusOK {
		t.Fatalf("declare: expected 200, got %d: %s", w.Code, w.Body.String())
	}

	// List files
	req = httptest.NewRequest("GET", "/api/files?folder_id=root", nil)
	req.Header.Set("X-Device-ID", dev.ID)
	w = httptest.NewRecorder()
	h.ListFiles(w, req, "test-user-files")

	if w.Code != http.StatusOK {
		t.Fatalf("list: expected 200, got %d", w.Code)
	}

	var files []File
	json.NewDecoder(w.Body).Decode(&files)
	if len(files) != 1 || files[0].Name != "test.txt" {
		t.Fatalf("expected 1 file 'test.txt', got %+v", files)
	}
}

func TestDeclareFileInvalidHash(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM devices WHERE user_id = 'test-user-badhash'")

	body, _ := json.Marshal(map[string]string{"name": "dev"})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateDevice(w, req, "test-user-badhash")
	var dev Device
	json.NewDecoder(w.Body).Decode(&dev)

	body, _ = json.Marshal(map[string]any{"hash": "tooshort", "size": 100, "name": "f.txt"})
	req = httptest.NewRequest("POST", "/api/files/declare", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-ID", dev.ID)
	w = httptest.NewRecorder()
	h.DeclareFile(w, req, "test-user-badhash")

	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", w.Code)
	}
}

func TestRevokeAndTrash(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM sources WHERE user_id = 'test-user-revoke'")
	defer pool.Exec(context.Background(), "DELETE FROM files WHERE user_id = 'test-user-revoke'")
	defer pool.Exec(context.Background(), "DELETE FROM devices WHERE user_id = 'test-user-revoke'")

	// Setup device + file
	body, _ := json.Marshal(map[string]string{"name": "dev"})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateDevice(w, req, "test-user-revoke")
	var dev Device
	json.NewDecoder(w.Body).Decode(&dev)

	hash := "1111111111111111111111111111111111111111111111111111111111111111"
	body, _ = json.Marshal(map[string]any{"hash": hash, "size": 512, "name": "revoke.txt"})
	req = httptest.NewRequest("POST", "/api/files/declare", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-ID", dev.ID)
	w = httptest.NewRecorder()
	h.DeclareFile(w, req, "test-user-revoke")

	// Revoke
	body, _ = json.Marshal(map[string]any{"hash": hash, "device_id": dev.ID})
	req = httptest.NewRequest("POST", "/api/files/revoke", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w = httptest.NewRecorder()
	h.RevokeFile(w, req, "test-user-revoke")

	if w.Code != http.StatusNoContent {
		t.Fatalf("revoke: expected 204, got %d", w.Code)
	}

	// Should appear in trash
	req = httptest.NewRequest("GET", "/api/trash", nil)
	w = httptest.NewRecorder()
	h.ListTrash(w, req, "test-user-revoke")

	if w.Code != http.StatusOK {
		t.Fatalf("trash: expected 200, got %d", w.Code)
	}

	// Should not appear in file list
	req = httptest.NewRequest("GET", "/api/files?folder_id=root", nil)
	req.Header.Set("X-Device-ID", dev.ID)
	w = httptest.NewRecorder()
	h.ListFiles(w, req, "test-user-revoke")

	var files []File
	json.NewDecoder(w.Body).Decode(&files)
	if len(files) != 0 {
		t.Fatalf("expected 0 files after revoke, got %d", len(files))
	}
}

func TestRequestFromSameDevice(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM requests WHERE user_id = 'test-user-selfreq'")
	defer pool.Exec(context.Background(), "DELETE FROM sources WHERE user_id = 'test-user-selfreq'")
	defer pool.Exec(context.Background(), "DELETE FROM files WHERE user_id = 'test-user-selfreq'")
	defer pool.Exec(context.Background(), "DELETE FROM devices WHERE user_id = 'test-user-selfreq'")

	// Setup
	body, _ := json.Marshal(map[string]string{"name": "dev"})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateDevice(w, req, "test-user-selfreq")
	var dev Device
	json.NewDecoder(w.Body).Decode(&dev)

	hash := "2222222222222222222222222222222222222222222222222222222222222222"
	body, _ = json.Marshal(map[string]any{"hash": hash, "size": 100, "name": "self.txt"})
	req = httptest.NewRequest("POST", "/api/files/declare", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-ID", dev.ID)
	w = httptest.NewRecorder()
	h.DeclareFile(w, req, "test-user-selfreq")

	// Request from same device should fail
	body, _ = json.Marshal(map[string]any{"hash": hash})
	req = httptest.NewRequest("POST", "/api/requests", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Device-ID", dev.ID)
	w = httptest.NewRecorder()
	h.CreateRequest(w, req, "test-user-selfreq")

	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for self-request, got %d: %s", w.Code, w.Body.String())
	}
}

func TestDeleteDevice(t *testing.T) {
	h, pool := setupTestHandler(t)
	defer pool.Close()
	defer pool.Exec(context.Background(), "DELETE FROM sources WHERE user_id = 'test-user-deldev'")
	defer pool.Exec(context.Background(), "DELETE FROM files WHERE user_id = 'test-user-deldev'")
	defer pool.Exec(context.Background(), "DELETE FROM devices WHERE user_id = 'test-user-deldev'")

	body, _ := json.Marshal(map[string]string{"name": "to-delete"})
	req := httptest.NewRequest("POST", "/api/devices", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	h.CreateDevice(w, req, "test-user-deldev")
	var dev Device
	json.NewDecoder(w.Body).Decode(&dev)

	// Delete
	req = httptest.NewRequest("DELETE", "/api/devices/"+dev.ID, nil)
	req.SetPathValue("id", dev.ID)
	w = httptest.NewRecorder()
	h.DeleteDevice(w, req, "test-user-deldev")

	if w.Code != http.StatusNoContent {
		t.Fatalf("expected 204, got %d: %s", w.Code, w.Body.String())
	}

	// Verify gone
	req = httptest.NewRequest("GET", "/api/devices", nil)
	w = httptest.NewRecorder()
	h.ListDevices(w, req, "test-user-deldev")
	var devices []Device
	json.NewDecoder(w.Body).Decode(&devices)
	if len(devices) != 0 {
		t.Fatalf("expected 0 devices, got %d", len(devices))
	}
}
