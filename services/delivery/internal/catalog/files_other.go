//go:build !unix

package catalog

import "os"

// Publication requires Unix file identity and link checks. Serving already
// staged packages and managing projects have no such platform dependency.
func regular(os.FileInfo) bool                       { return false }
func openRegular(*os.Root, string) (*os.File, error) { return nil, os.ErrInvalid }
