import "mocha";
import { expect } from "chai";
import { KeyUtilities } from "../models/key-utilities";
import { OTPAlgorithm, OTPType } from "../models/otp";

mocha.setup("bdd");

// Public test key from RFC 7836, Appendix B, in both supported encodings.
const hexKey =
  "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const base32Key = "AAAQEAYEAUDAOCAJBIFQYDIOB4IBCEQTCQKRMFYYDENBWHA5DYPQ";

// gostcrypto 1.2.5 generated the HMACs for these 8-byte big-endian counters.
// Its HMACs match the RFC 7836 vectors. The codes use RFC 4226 truncation.
const vectors = [
  {
    algorithm: OTPAlgorithm.GOST3411_2012_256,
    cases: [
      { counter: 0, expected: "333758" },
      { counter: 0x1_0000_002a, expected: "954254" },
    ],
  },
  {
    algorithm: OTPAlgorithm.GOST3411_2012_512,
    cases: [
      { counter: 0, expected: "064540" },
      { counter: 0x1_0000_002a, expected: "909307" },
    ],
  },
];

describe("Test GOST 2012", () => {
  for (const { algorithm, cases } of vectors) {
    describe(OTPAlgorithm[algorithm], () => {
      for (const { counter, expected } of cases) {
        it(`generates Base32 HOTP for counter ${counter}`, () => {
          expect(
            KeyUtilities.generate(
              OTPType.hotp,
              base32Key,
              counter,
              30,
              6,
              algorithm,
            ),
          ).to.equal(expected);
        });

        it(`generates hexadecimal HOTP for counter ${counter}`, () => {
          expect(
            KeyUtilities.generate(
              OTPType.hhex,
              hexKey,
              counter,
              30,
              6,
              algorithm,
            ),
          ).to.equal(expected);
        });
      }
    });
  }
});
