package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
)

// Only explicitly named public files are exposed; never list the data directory.
func registerMappingsRoutes(mux *http.ServeMux, directory string) {
	for _, name := range []string{"anime-mappings.bin.gz", "SHA256SUMS", "NOTICE.txt", "SOURCE.json"} {
		mux.HandleFunc("/mappings/"+name, func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				w.Header().Set("Allow", "GET, HEAD")
				w.WriteHeader(http.StatusMethodNotAllowed)
				return
			}
			file, err := os.Open(filepath.Join(directory, name))
			if err != nil {
				http.NotFound(w, r)
				return
			}
			defer file.Close()
			info, err := file.Stat()
			if err != nil || !info.Mode().IsRegular() {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("Cache-Control", "public, max-age=3600")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("ETag", fmt.Sprintf(`W/"%x-%x"`, info.Size(), info.ModTime().UnixNano()))
			http.ServeContent(w, r, name, info.ModTime(), file)
		})
	}
}
