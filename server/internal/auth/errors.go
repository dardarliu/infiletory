package auth

import "errors"

var (
	ErrNoToken     = errors.New("no authorization token")
	ErrInvalidToken = errors.New("invalid token")
)
