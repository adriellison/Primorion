/** Files that hold credentials by nature. They never enter a copy of the project nor a result, whatever its .gitignore says. */
const TEMPLATE = /^\.env\.(?:[\w-]+\.)*(?:example|sample|template|dist)$/i;
const NAMES = [/^\.env(\..+)?$/i, /\.(pfx|p12|pem|key|jks|keystore)$/i, /^id_(rsa|dsa|ecdsa|ed25519)(\..+)?$/i, /^\.(npmrc|pypirc|netrc)$/i];
const base = (file: string) => file.split("/").at(-1)!;
export const isTemplate = (file: string) => TEMPLATE.test(base(file));
export const isSecretFile = (file: string) => !isTemplate(file) && !base(file).endsWith(".pub") && NAMES.some(n => n.test(base(file)));
/** The ones a Git repository should never carry. Public settings such as `.env.production` of a front end are common, so they are not here. */
export const isPrivateFile = (file: string) => /^\.env(\.local|\..+\.local)?$/i.test(base(file)) || /^id_(rsa|dsa|ecdsa|ed25519)$/i.test(base(file));
