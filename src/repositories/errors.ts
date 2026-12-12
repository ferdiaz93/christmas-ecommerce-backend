/** Raised by any UserRepository implementation when the email is already registered (Prisma P2002). */
export class EmailAlreadyExistsError extends Error {
  constructor() {
    super('Email already exists');
    this.name = 'EmailAlreadyExistsError';
  }
}
