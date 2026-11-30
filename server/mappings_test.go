package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestMappingsCachedDownload(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "anime-mappings.bin.gz"), []byte("fixture"), 0600); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	registerMappingsRoutes(mux, dir)
	first := httptest.NewRecorder()
	mux.ServeHTTP(first, httptest.NewRequest("GET", "/mappings/anime-mappings.bin.gz", nil))
	if first.Code != 200 || first.Body.String() != "fixture" {
		t.Fatalf("download: %d %q", first.Code, first.Body.String())
	}
	req := httptest.NewRequest("GET", "/mappings/anime-mappings.bin.gz", nil)
	req.Header.Set("If-None-Match", first.Header().Get("ETag"))
	cached := httptest.NewRecorder()
	mux.ServeHTTP(cached, req)
	if cached.Code != 304 || cached.Body.Len() != 0 {
		t.Fatalf("conditional download: %d", cached.Code)
	}
	for _, path := range []string{"/mappings/", "/mappings/private.txt", "/mappings/NOTICE.txt"} {
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, httptest.NewRequest("GET", path, nil))
		if response.Code != 404 {
			t.Fatalf("unexpected file served: %s (%d)", path, response.Code)
		}
	}
}
