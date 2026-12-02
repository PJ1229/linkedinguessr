-- "Is this you?" auto-link: a signed-in player can tap-confirm that an existing public profile is them.
-- Read-only link: the claim only feeds For You (and keeps that profile out of their own deck). It grants no edit or removal rights.
ALTER TABLE accounts ADD COLUMN claimed_profile_id TEXT;
