import { describe, expect, it } from "vitest";
import {
  currentVersions,
  fingerprint,
  readReleased,
  withNewVersions,
} from "./released-versions.js";

const current = currentVersions();

describe("released model versions", () => {
  // AC 03-3
  it.each(current)("keeps v$version of $name as it shipped", (model) => {
    const hash = readReleased()[model.documentType]?.[String(model.version)];
    expect(
      hash,
      `v${model.version} of ${model.name} is not recorded: run document-models/released-versions.ts --write`,
    ).toBeDefined();
    expect(
      fingerprint(model) === hash,
      `v${model.version} of ${model.name} shipped: add v${model.version + 1} and an upgrades/ transition (07-add-a-version.md)`,
    ).toBe(true);
  });

  // AC 03-3
  it("keeps every released version in the package", () => {
    for (const [type, versions] of Object.entries(readReleased())) {
      for (const version of Object.keys(versions)) {
        expect(
          current.some(
            (model) =>
              model.documentType === type && model.version === Number(version),
          ),
          `v${version} of ${type} was released and is gone from the package`,
        ).toBe(true);
      }
    }
  });

  // AC 03-3
  it("tells a changed shape from a changed description", () => {
    const model = current.find((m) => m.documentType.endsWith("/initiative"))!;
    const edited = structuredClone(model);
    const spec = edited.definition.specifications[0] as unknown as {
      types: {
        kind: string;
        fields?: { name: string; description: unknown }[];
      }[];
    };
    const fields = spec.types.find((type) => type.kind === "object")!.fields!;
    fields[0].description = "Words only.";
    expect(fingerprint(edited)).toBe(fingerprint(model));
    fields[0].name = "renamed";
    expect(fingerprint(edited)).not.toBe(fingerprint(model));
  });

  // AC 03-3
  it("adds a new version to the record and never rewrites a released one", () => {
    const released = readReleased();
    const [first] = current;
    const tampered = {
      ...released,
      [first.documentType]: { [String(first.version)]: "0".repeat(64) },
    };
    expect(
      withNewVersions(tampered, current)[first.documentType][
        String(first.version)
      ],
    ).toBe("0".repeat(64));
    expect(withNewVersions({}, current)).toStrictEqual(released);
  });
});
