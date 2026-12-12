/** Raised by any UserRepository implementation when the email is already registered (Prisma P2002). */
export class EmailAlreadyExistsError extends Error {
  constructor() {
    super('Email already exists');
    this.name = 'EmailAlreadyExistsError';
  }
}

/** Raised by any ReviewRepository implementation when the user already reviewed the product (Prisma P2002). */
export class ReviewAlreadyExistsError extends Error {
  constructor() {
    super('Review already exists');
    this.name = 'ReviewAlreadyExistsError';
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

/**
 * No longer thrown: the slug cannot be edited after creation (a patch with slug fails with
 * InvalidProductError "unknownField"). Kept only so existing imports keep compiling; remove it
 * once nothing imports it.
 */
export class ProductSlugTakenError extends Error {
  constructor() {
    super('Product slug already exists');
    this.name = 'ProductSlugTakenError';
  }
}
