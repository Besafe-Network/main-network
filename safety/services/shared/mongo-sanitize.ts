import express from 'express';

/**
 * Recursively strips keys beginning with '$' or containing '.' from request
 * data. Such keys are never legitimate client input — they only exist to
 * smuggle MongoDB operators ($ne, $gt, $where) or dot-notation paths into
 * queries when user input reaches a filter object.
 */
function deepSanitize(value: any): void {
  if (!value || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') || key.includes('.')) {
      delete value[key];
      continue;
    }
    deepSanitize(value[key]);
  }
}

export function mongoSanitizeMiddleware(req: express.Request, _res: express.Response, next: express.NextFunction) {
  deepSanitize(req.body);
  deepSanitize(req.query);
  deepSanitize(req.params);
  next();
}
