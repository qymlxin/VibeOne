package host

import (
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
)

var assetName = regexp.MustCompile("^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,240}$")
var assetType = map[string]string{
	"js": "text/javascript; charset=utf-8", "mjs": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
	"json": "application/json", "wasm": "application/wasm",
	"woff": "font/woff", "woff2": "font/woff2", "ttf": "font/ttf",
	"png": "image/png", "svg": "image/svg+xml", "webp": "image/webp",
	"jpg": "image/jpeg", "jpeg": "image/jpeg", "ico": "image/x-icon",
}

func (s *Server) static(w http.ResponseWriter, r *http.Request) error {
	if r.Method != "GET" && r.Method != "HEAD" {
		return missing
	}
	path := strings.TrimPrefix(r.URL.Path, "/")
	mime := "text/html; charset=utf-8"
	switch {
	case path == "":
		path = "index.html"
	case path == "favicon.svg":
		mime = assetType["svg"]
	case strings.HasPrefix(path, "assets/"):
		ext := strings.LastIndexByte(path, '.')
		if ext < 0 {
			return missing
		}
		mime = assetType[path[ext+1:]]
		if mime == "application/json" && path != "assets/apps/catalog.json" {
			return missing
		}
		if mime == "" {
			return missing
		}
	default:
		return missing
	}
	// Open every component under a pinned parent. Reject links even when they
	// point back into the web directory. Check inode identity after opening.
	root := s.web
	dirs := strings.Split(path, "/")
	if len(path) > 512 {
		return missing
	}
	for i, part := range dirs {
		if !assetName.MatchString(part) {
			return missing
		}
		info, e := root.Lstat(part)
		if e != nil || info.Mode()&os.ModeSymlink != 0 {
			return missing
		}
		if i < len(dirs)-1 {
			if !info.IsDir() {
				return missing
			}
			sub, e := root.OpenRoot(part)
			if e != nil {
				return missing
			}
			defer sub.Close()
			actual, e := sub.Stat(".")
			if e != nil || !os.SameFile(info, actual) {
				return missing
			}
			root = sub
			continue
		}
		if !info.Mode().IsRegular() {
			return missing
		}
		file, e := openAsset(root, part)
		if e != nil {
			return missing
		}
		defer file.Close()
		actual, e := file.Stat()
		if e != nil || !os.SameFile(info, actual) || !singleLink(actual) {
			return missing
		}
		if actual.Size() > 16<<20 {
			return tooLarge
		}
		w.Header().Set("Content-Type", mime)
		w.Header().Set("Content-Length", strconv.FormatInt(actual.Size(), 10))
		if r.Method == "GET" {
			_, _ = io.CopyN(w, file, actual.Size())
		}
	}
	return nil
}
