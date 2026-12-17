-- Update 85: "What's this post about?" – the owner's outline, and AI rewrites with one-step undo.
ALTER TABLE social_media ADD COLUMN outline TEXT;        -- the outline for the whole photo/video (starts as the technician's note)
ALTER TABLE social_media ADD COLUMN scene TEXT;          -- what the AI saw, kept so rewrites don't need to look again
ALTER TABLE social_posts ADD COLUMN outline TEXT;        -- the outline this post was written from (a video clip can have its own)
ALTER TABLE social_posts ADD COLUMN prev_caption TEXT;   -- before the last rewrite (Undo)
ALTER TABLE social_posts ADD COLUMN prev_title TEXT;
ALTER TABLE social_posts ADD COLUMN written_by TEXT;     -- 'ai' | 'ai-outline' | 'owner'
