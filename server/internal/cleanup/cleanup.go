package cleanup

import (
	"context"
	"log"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

func StartCleanupJob(ctx context.Context, pool *pgxpool.Pool) {
	ticker := time.NewTicker(1 * time.Hour)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			run(ctx, pool)
		}
	}
}

func run(ctx context.Context, pool *pgxpool.Pool) {
	// Delete expired sources
	tag, err := pool.Exec(ctx,
		"DELETE FROM sources WHERE expires_at IS NOT NULL AND expires_at < NOW()")
	if err != nil {
		log.Printf("cleanup sources: %v", err)
		return
	}
	if tag.RowsAffected() > 0 {
		log.Printf("cleanup: deleted %d expired sources", tag.RowsAffected())
	}

	// Delete orphaned files (no sources remaining)
	tag, err = pool.Exec(ctx, `
		DELETE FROM files f
		WHERE NOT EXISTS (SELECT 1 FROM sources s WHERE s.hash = f.hash AND s.user_id = f.user_id)`)
	if err != nil {
		log.Printf("cleanup files: %v", err)
		return
	}
	if tag.RowsAffected() > 0 {
		log.Printf("cleanup: deleted %d orphaned files", tag.RowsAffected())
	}
}
