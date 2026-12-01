// The local certificate authority of the demo (R-05). WebGPU and the Decisions API require a secure
// context: http://localhost already is one on this computer, but the phone on the network needs
// HTTPS. So the server gets a certificate of its own, signed by a CA made here, on first run.
//
//   ~/.som-webcore/ca/   (SOM_PLAYGROUND_CA overrides it)
//     ca.key.pem         the CA's private key (0600; never leaves this machine)
//     ca.crt.pem         the CA certificate — the one file a phone has to install and trust
//     server.key.pem     the server's private key (0600)
//     server.crt.pem     the server certificate (SAN: localhost, 127.0.0.1, ::1 and the LAN IPs)
//
// Nothing here is committed: the directory lives outside the repository, and the README says how to
// install the CA on a phone and how to remove it (and the directory) afterwards. The RSA keys come
// from Node's crypto; node-forge (MIT) writes and signs the X.509 certificates.

import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import forge from 'node-forge';

const DAY_MS = 86_400_000;
/** The CA lasts 10 years; the leaf 397 days (Apple's limit for server certificates). */
const CA_DAYS = 3650;
const LEAF_DAYS = 397;
/** The leaf is renewed when it has less than this left, or when the LAN address changed. */
const RENEW_BEFORE_DAYS = 30;

/** The directory of the local CA: outside the repository, never committed. @returns {string} */
export function caDirectory() {
  return process.env.SOM_PLAYGROUND_CA || join(homedir(), '.som-webcore', 'ca');
}

/** `~/.som-webcore/ca` for messages: no home directory bleeding into the page or the terminal. */
export function displayPath(path) {
  const home = homedir();
  return path.startsWith(home) ? `~${path.slice(home.length)}` : path;
}

/** The SHA-256 fingerprint of a PEM certificate, as phones show it: AA:BB:… */
export function fingerprintOf(certPem) {
  const der = Buffer.from(forge.pki.pemToDer(certPem).getBytes(), 'binary');
  const hex = createHash('sha256').update(der).digest('hex').toUpperCase();
  return hex.match(/../g)?.join(':') ?? hex;
}

/** A fresh RSA-2048 key pair, as PEM (PKCS#1 private key for node-forge, SPKI public key). */
function newKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  return { publicKey, privateKey };
}

/** A positive serial number, as node-forge expects it: hexadecimal text. */
function newSerial() {
  return `0${randomBytes(15).toString('hex')}`;
}

/** The CA certificate, self-signed. @returns {{ certPem: string, keyPem: string }} */
function createCa(now) {
  const keys = newKeyPair();
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(keys.publicKey);
  cert.serialNumber = newSerial();
  cert.validity.notBefore = new Date(now.getTime() - DAY_MS);
  cert.validity.notAfter = new Date(now.getTime() + CA_DAYS * DAY_MS);
  const subject = [
    { name: 'commonName', value: 'SOM WebCore local development CA' },
    { name: 'organizationName', value: 'SOM WebCore' },
    { name: 'organizationalUnitName', value: 'Local development only' },
  ];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true, critical: true },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(keys.privateKey), forge.md.sha256.create());
  return { certPem: forge.pki.certificateToPem(cert), keyPem: keys.privateKey };
}

/** The server certificate, signed by the CA. @param {{ caCertPem: string, caKeyPem: string, names: string[], ips: string[], now: Date }} o */
function createServerCertificate({ caCertPem, caKeyPem, names, ips, now }) {
  const keys = newKeyPair();
  const ca = forge.pki.certificateFromPem(caCertPem);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(keys.publicKey);
  cert.serialNumber = newSerial();
  cert.validity.notBefore = new Date(now.getTime() - DAY_MS);
  cert.validity.notAfter = new Date(now.getTime() + LEAF_DAYS * DAY_MS);
  cert.setSubject([
    { name: 'commonName', value: names[0] },
    { name: 'organizationName', value: 'SOM WebCore' },
    { name: 'organizationalUnitName', value: 'Local development only' },
  ]);
  cert.setIssuer(ca.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    {
      name: 'subjectAltName',
      altNames: [
        ...names.map((value) => ({ type: 2, value })),
        ...ips.map((ip) => ({ type: 7, ip })),
      ],
    },
    { name: 'subjectKeyIdentifier' },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(caKeyPem), forge.md.sha256.create());
  return { certPem: forge.pki.certificateToPem(cert), keyPem: keys.privateKey };
}

/** The names and addresses a certificate must cover to serve the demo. */
function wantedNames(lanIp) {
  const names = ['localhost'];
  const ips = ['127.0.0.1', '::1'];
  if (lanIp && !ips.includes(lanIp)) ips.push(lanIp);
  return { names, ips };
}

/** Whether a PEM certificate covers every wanted name/address and lasts long enough. */
function covers(certPem, { names, ips }) {
  try {
    const cert = forge.pki.certificateFromPem(certPem);
    if (cert.validity.notAfter.getTime() - Date.now() < RENEW_BEFORE_DAYS * DAY_MS) return false;
    const alt = cert.getExtension('subjectAltName');
    const known = new Set((alt?.altNames ?? []).map((/** @type {any} */ a) => (a.type === 7 ? a.ip : a.value)));
    return [...names, ...ips].every((name) => known.has(name));
  } catch {
    return false;
  }
}

function writePrivate(path, pem) {
  writeFileSync(path, pem);
  try {
    chmodSync(path, 0o600);
  } catch {
    // Windows has no POSIX permission bits: the file is protected by the user profile.
  }
}

/**
 * Ensures the CA and the server certificate under `directory`, creating what is missing and renewing
 * the leaf when the LAN address changed or the certificate is close to expiring.
 * @param {{ directory?: string, lanIp?: string, now?: Date, log?: (line: string) => void }} [options]
 * @returns {{ directory: string, caFile: string, certPem: string, keyPem: string, caCertPem: string,
 *             caFingerprint: string, created: boolean, leafCreated: boolean, names: string[], ips: string[] }}
 */
export function ensureCertificates({ directory = caDirectory(), lanIp = '', now = new Date(), log = () => {} } = {}) {
  mkdirSync(directory, { recursive: true });
  const caKeyFile = join(directory, 'ca.key.pem');
  const caCertFile = join(directory, 'ca.crt.pem');
  const serverKeyFile = join(directory, 'server.key.pem');
  const serverCertFile = join(directory, 'server.crt.pem');
  const { names, ips } = wantedNames(lanIp);

  let created = false;
  if (!existsSync(caKeyFile) || !existsSync(caCertFile)) {
    const ca = createCa(now);
    writePrivate(caKeyFile, ca.keyPem);
    writeFileSync(caCertFile, ca.certPem);
    created = true;
    log(`CA local criada em ${displayPath(directory)} (instale-a no celular: README da demo)`);
  }
  const caKeyPem = readFileSync(caKeyFile, 'utf8');
  const caCertPem = readFileSync(caCertFile, 'utf8');

  let leafCreated = false;
  let certPem = existsSync(serverCertFile) ? readFileSync(serverCertFile, 'utf8') : '';
  let keyPem = existsSync(serverKeyFile) ? readFileSync(serverKeyFile, 'utf8') : '';
  if (!certPem || !keyPem || !covers(certPem, { names, ips })) {
    const leaf = createServerCertificate({ caCertPem, caKeyPem, names, ips, now });
    certPem = leaf.certPem;
    keyPem = leaf.keyPem;
    writeFileSync(serverCertFile, certPem);
    writePrivate(serverKeyFile, keyPem);
    leafCreated = true;
  }

  return {
    directory,
    caFile: caCertFile,
    certPem,
    keyPem,
    caCertPem,
    caFingerprint: fingerprintOf(caCertPem),
    created,
    leafCreated,
    names,
    ips,
  };
}
