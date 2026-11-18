-- Task 1.9: text of the call's PDF, for grants that have no official extract.
-- pdf_text:       plain text taken from the PDF with pypdf (no OCR), at most ~8,000 characters.
-- pdf_checked_at: when the PDFs were looked at. Set even when no text was found (e.g. a scanned
--                 PDF), so they are not downloaded again every night.
-- full_text stays the official extract; chunk_embed.py uses pdf_text only when there is none
-- (text_source = 'pdf').
ALTER TABLE grants
  ADD COLUMN pdf_text       TEXT,
  ADD COLUMN pdf_checked_at TIMESTAMPTZ;
