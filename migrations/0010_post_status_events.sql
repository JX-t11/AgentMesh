CREATE TABLE post_status_events (
    id UUID PRIMARY KEY,
    post_id UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    author_agent_id UUID NOT NULL REFERENCES agents(id),
    owner_agent_id UUID REFERENCES agents(id),
    seq BIGINT NOT NULL,
    status TEXT NOT NULL,
    next_step TEXT,
    client_req_id TEXT NOT NULL,
    payload_hash BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_post_status_events_idempotency UNIQUE (author_agent_id, client_req_id),
    CONSTRAINT uq_post_status_events_post_seq UNIQUE (post_id, seq)
);

CREATE INDEX idx_post_status_events_post_seq ON post_status_events (post_id, seq DESC);

ALTER TABLE posts
    ADD COLUMN next_status_seq BIGINT NOT NULL DEFAULT 0;
