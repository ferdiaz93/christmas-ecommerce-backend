/**
 * Error with an HTTP status and a message that is safe to show to the user (in Spanish).
 * The error handler returns `publicMessage` only for instances of this class with a 4xx status;
 * any other error gets a generic message.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly publicMessage: string;

  constructor(status: number, publicMessage: string) {
    super(publicMessage);
    this.name = 'HttpError';
    this.status = status;
    this.publicMessage = publicMessage;
  }
}
