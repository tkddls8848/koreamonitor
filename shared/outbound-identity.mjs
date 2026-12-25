// How this code introduces itself to outside services: one neutral value that names no product or person.
// Providers that require a contact (SEC, HDX HAPI, Wikimedia) get DATA_CONTACT_EMAIL when the owner sets it.
export const CLIENT_NAME = 'personal-data-client';
export const CLIENT_USER_AGENT = `${CLIENT_NAME}/1.0`;

export function dataContactEmail(env = process.env) {
  return (env.DATA_CONTACT_EMAIL ?? '').trim();
}

export function contactUserAgent(env = process.env) {
  const email = dataContactEmail(env);
  return email ? `${CLIENT_USER_AGENT} (${email})` : CLIENT_USER_AGENT;
}

/** HDX HAPI's app_identifier: base64 of `application`, plus `:email` when a contact is configured. */
export function hapiAppIdentifier(env = process.env) {
  const email = dataContactEmail(env);
  return Buffer.from(email ? `${CLIENT_NAME}:${email}` : CLIENT_NAME).toString('base64');
}
