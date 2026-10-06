import express from 'express';

// The file limit is enforced after multipart decoding. Allow bounded overhead
// for the form boundary and headers while still limiting buffered request size.
const MAX_REQUEST_BYTES = 3 * 1024 * 1024;

export function receiveCourseCsvUpload(req, res, next) {
  express.raw({ type: 'multipart/form-data', limit: MAX_REQUEST_BYTES })(req, res, (error) => {
    if (!error) return next();

    const status = error.status === 413 ? 413 : 400;
    const message = status === 413
      ? 'The CSV upload is too large.'
      : 'The CSV upload could not be read.';
    return res.status(status).json({
      error: message,
      rowErrors: [{ row: 1, message }],
    });
  });
}
