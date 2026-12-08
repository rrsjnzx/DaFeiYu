export class ModelValidationError extends Error{
  readonly issues:{field:string;reason:string}[];
  constructor(code:string,issues:{field:string;reason:string}[]){super(code);this.issues=issues;}
}
