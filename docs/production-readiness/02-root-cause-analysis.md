# Root causes and boundaries

|Finding|Evidence|Correction|
|---|---|---|
|Period counts stopped at 50|A PostgreSQL test seeded 53 rows and expected 51 completed. The old endpoint reported 48, plus one failed and one blocked.|Aggregate the whole authorized window before bounding detail.|
|Completion counted as verification|The old coverage fields reused completed, failed and partial counts. The test includes completed records with unknown verification.|Group by verification independently. The regression checks 52 unknown.|
|Misleading activity and attention|The chart bucketed only recent records and discarded older buckets. Approval, exception and unread counts inherited zero defaults.|Show period totals for incomplete samples. Read current queues and member inbox inside tenant scope.|
|Read-only custom roles could trigger restricted calls|The shared read role includes data.read and roi.read. The endpoint requires task.read, run.read or audit.read.|Gate the query on those exact capabilities. Browser assertions count requests. The first test setup retained task.read and run.read, so its expected denial was invalid.|
|Read messages appeared in the unread badge|The web client sent Document 05's unread parameter. The route only consumed unread_only.|Honor the documented parameter while retaining compatibility. Mark truncated counts with a plus sign.|
|Recovery smoke assumed email|The pilot redirects recovery to the recovery-code form.|Assert the code field and destination at both widths.|

The HTTP 502 occurred at Render routing. Its underlying cause remains unknown. No evidence connects it to dashboard queries or establishes the cause of the earlier 54fb103 incident.
