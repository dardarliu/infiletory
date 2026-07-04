CREATE TABLE devices (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    TEXT NOT NULL,
    name       TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_devices_user_id ON devices(user_id);

CREATE TABLE folders (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    TEXT NOT NULL,
    parent_id  UUID REFERENCES folders(id) ON DELETE RESTRICT,
    name       TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE(user_id, parent_id, name)
);

CREATE INDEX idx_folders_user_id ON folders(user_id);

CREATE TABLE files (
    hash        TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    size        BIGINT NOT NULL,
    name        TEXT NOT NULL,
    folder_id   UUID REFERENCES folders(id),
    declared_at TIMESTAMP NOT NULL DEFAULT NOW(),
    PRIMARY KEY (hash, user_id)
);

CREATE INDEX idx_files_user_id ON files(user_id);
CREATE INDEX idx_files_folder_id ON files(folder_id);

CREATE TABLE sources (
    hash        TEXT NOT NULL,
    user_id     TEXT NOT NULL,
    device_id   UUID NOT NULL REFERENCES devices(id),
    declared_at TIMESTAMP NOT NULL DEFAULT NOW(),
    revoked_at  TIMESTAMP,
    expires_at  TIMESTAMP,
    UNIQUE(hash, device_id),
    FOREIGN KEY (hash, user_id) REFERENCES files(hash, user_id) ON DELETE CASCADE
);

CREATE INDEX idx_sources_device_id ON sources(device_id);
CREATE INDEX idx_sources_expires_at ON sources(expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE requests (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hash       TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    requester  UUID NOT NULL REFERENCES devices(id),
    status     TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'matched', 'transferring', 'completed', 'failed')),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_requests_user_id ON requests(user_id);
CREATE INDEX idx_requests_status ON requests(status) WHERE status = 'pending';
