/** Raised by any UserRepository implementation when the email is already registered (Prisma P2002). */
export class EmailAlreadyExistsError extends Error {
  constructor() {
    super('Email already exists');
    this.name = 'EmailAlreadyExistsError';
  }
}

/** Raised by ProductRepository writes when the data breaks the product rules (src/lib/product-input.ts). */
export class InvalidProductError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(`Invalid product field: ${field}`);
    this.name = 'InvalidProductError';
    this.field = field;
  }
}
