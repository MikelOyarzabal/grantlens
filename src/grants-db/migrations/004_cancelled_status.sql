-- New status 'cancelled' for grants the BDNS marks as cancelled ("ANULADA ..." in the title,
-- or an announcement that "deja sin efecto la convocatoria"). Search never returns them.

ALTER TABLE grants DROP CONSTRAINT grants_status_check;
ALTER TABLE grants ADD CONSTRAINT grants_status_check
  CHECK (status IN ('open', 'closed', 'unknown', 'cancelled'));
