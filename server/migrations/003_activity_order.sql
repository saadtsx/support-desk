-- Multiple events can share a transaction timestamp. Preserve dispatch order.
ALTER TABLE activities ADD COLUMN sequence bigint GENERATED ALWAYS AS IDENTITY;
