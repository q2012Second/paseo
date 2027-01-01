/** Its message is the whole text for the user, such as which file is over the size limit. */
export class AttachmentRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AttachmentRefusedError";
  }
}
