package auth

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/lestrrat-go/jwx/v2/jwk"
	"github.com/lestrrat-go/jwx/v2/jwt"
)

type Verifier struct {
	cache  *jwk.Cache
	jwksURL string
}

func NewVerifier(ctx context.Context, jwksURL string) (*Verifier, error) {
	cache := jwk.NewCache(ctx)
	err := cache.Register(jwksURL, jwk.WithRefreshInterval(1*time.Hour))
	if err != nil {
		return nil, err
	}

	// Force initial fetch
	_, err = cache.Refresh(ctx, jwksURL)
	if err != nil {
		return nil, err
	}

	return &Verifier{cache: cache, jwksURL: jwksURL}, nil
}

func (v *Verifier) Authenticate(r *http.Request) (userID string, err error) {
	header := r.Header.Get("Authorization")
	token := strings.TrimPrefix(header, "Bearer ")
	if token == "" || token == header {
		return "", ErrNoToken
	}

	keyset, err := v.cache.Get(r.Context(), v.jwksURL)
	if err != nil {
		return "", err
	}

	parsed, err := jwt.Parse([]byte(token), jwt.WithKeySet(keyset))
	if err != nil {
		return "", ErrInvalidToken
	}

	sub := parsed.Subject()
	if sub == "" {
		return "", ErrInvalidToken
	}

	return sub, nil
}
