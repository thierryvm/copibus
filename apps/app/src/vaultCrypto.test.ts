import { describe, expect, it } from "vitest";
import {
  WrongSecretError,
  changePassphrase,
  createVault,
  newRecoveryCode,
  normalizeRecoveryCode,
  parseVaultBlob,
  renewRecoveryCode,
  saveItems,
  unlockVault,
  type VaultItem,
} from "./vaultCrypto.ts";

const PASS = "bus du matin 64";
const items: VaultItem[] = [
  { id: "a", kind: "pin_carte", label: "PIN carte verte", value: "4821" },
  { id: "b", kind: "code_pompe", label: "Code pompe gasoil", value: "90317", note: "Banneux" },
];

describe("driver vault", () => {
  it("opens with its passphrase and never stores a secret in clear", async () => {
    const { blob, vault } = await createVault(PASS, items);
    const text = JSON.stringify(blob);
    for (const secret of ["4821", "90317", "PIN carte", "Banneux", PASS]) expect(text).not.toContain(secret);
    expect(vault.items).toEqual(items);
    expect((await unlockVault(blob, PASS)).items).toEqual(items);
  }, 30_000);

  it("refuses a wrong passphrase and a short one", async () => {
    const { blob } = await createVault(PASS);
    await expect(unlockVault(blob, "bus du soir 65")).rejects.toBeInstanceOf(WrongSecretError);
    await expect(createVault("court")).rejects.toThrow();
  }, 30_000);

  it("saves new items with a new nonce, and a tampered blob does not open", async () => {
    const { blob, vault } = await createVault(PASS, items);
    const next = await saveItems(blob, vault, [...items, { id: "c", kind: "matricule", label: "Matricule", value: "12345" }]);
    expect(next.data.iv).not.toBe(blob.data.iv);
    expect((await unlockVault(next, PASS)).items).toHaveLength(3);
    // The data box swapped in for the wrapped key: refused by the additional data.
    await expect(unlockVault({ ...next, pass: next.data }, PASS)).rejects.toBeInstanceOf(WrongSecretError);
  }, 30_000);

  it("a forgotten passphrase is replaced with the recovery code, typed loosely", async () => {
    const { blob, recoveryCode } = await createVault(PASS, items);
    const typed = recoveryCode.toLowerCase().replace(/-/g, " ");
    const next = await changePassphrase(blob, { recoveryCode: typed }, "nouvelle phrase 2027");
    expect((await unlockVault(next, "nouvelle phrase 2027")).items).toEqual(items);
    await expect(unlockVault(next, PASS)).rejects.toBeInstanceOf(WrongSecretError);
    await expect(changePassphrase(blob, { recoveryCode: newRecoveryCode() }, "autre phrase 123")).rejects.toBeInstanceOf(WrongSecretError);
  }, 60_000);

  it("a renewed recovery code replaces the old one", async () => {
    const { blob, recoveryCode } = await createVault(PASS);
    const { blob: next, recoveryCode: fresh } = await renewRecoveryCode(blob, PASS);
    expect(fresh).not.toBe(recoveryCode);
    await expect(changePassphrase(next, { recoveryCode }, "x".repeat(12))).rejects.toBeInstanceOf(WrongSecretError);
    await expect(changePassphrase(next, { recoveryCode: fresh }, "x".repeat(12))).resolves.toBeTruthy();
  }, 60_000);

  it("recovery codes are 25 Crockford symbols in groups of five", () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{5}-){4}[0-9A-HJKMNP-TV-Z]{5}$/);
    expect(normalizeRecoveryCode("abcde-OLI12")).toBe("ABCDE01112");
  });

  it("refuses a blob that would make a guess cheap", async () => {
    const { blob } = await createVault(PASS);
    expect(parseVaultBlob(JSON.parse(JSON.stringify(blob)))).not.toBeNull();
    expect(parseVaultBlob({ ...blob, kdf: { ...blob.kdf, iter: 1000 } })).toBeNull();
    expect(parseVaultBlob({ ...blob, v: 2 })).toBeNull();
    expect(parseVaultBlob("nope")).toBeNull();
  }, 30_000);
});
