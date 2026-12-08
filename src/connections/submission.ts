// Only preflight and explicit platform rejection prove no submission occurred.
// A transport error after POST remains uncertain and must not be retried.
export class NotSubmittedError extends Error {
  readonly submitted=false;
  constructor(error:unknown){super(error instanceof Error?error.message:String(error));}
}
export async function preflight<T>(check:()=>Promise<T>){try{return await check();}catch(e){throw new NotSubmittedError(e);}}

// All three identifiers come from the selected platform comment receipt.
export type CommentRecipient={rootId:string;parentId:string;authorId:string};
