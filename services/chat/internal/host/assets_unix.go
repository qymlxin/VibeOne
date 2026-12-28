//go:build unix

package host

import (
	"os"
	"syscall"
)

func openAsset(dir *os.Root, file string) (*os.File, error) {
	return dir.OpenFile(file, os.O_RDONLY|syscall.O_NONBLOCK|syscall.O_NOFOLLOW, 0)
}

func singleLink(info os.FileInfo) bool {
	meta, ok := info.Sys().(*syscall.Stat_t)
	return ok && meta.Nlink == 1
}
