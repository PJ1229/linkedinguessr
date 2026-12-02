-- Club buckets for the Local Daily (shift, v1, tek, ...): JSON array of club keys the person belongs to.
ALTER TABLE profiles ADD COLUMN clubs TEXT NOT NULL DEFAULT '[]';
