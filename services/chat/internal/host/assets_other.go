//go:build !unix

package host

import "os"

func openAsset(dir *os.Root, file string) (*os.File, error) { return dir.Open(file) }
func singleLink(info os.FileInfo) bool                      { return info.Mode().IsRegular() }
