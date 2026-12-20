//go:build unix

package catalog

import (
	"os"
	"syscall"
)

func regular(st os.FileInfo) bool {
	stat, ok := st.Sys().(*syscall.Stat_t)
	return st.Mode().IsRegular() && ok && stat.Nlink == 1
}

func openRegular(root *os.Root, name string) (*os.File, error) {
	// Nonblocking open guards against substitution of a FIFO between lstat
	// and open. Verify the actual file identity before reading it.
	return root.OpenFile(name, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
}
