import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { describe, expect, it } from "vitest"

const SRC = join(process.cwd(), "src")
const TEST_DIR = join(SRC, "test")
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(["'`])([^"'`]+)\1/g

function resolvesToTestDir(file: string, specifier: string): boolean {
  const target = specifier.startsWith("@/")
    ? join(SRC, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(file), specifier)
      : specifier.startsWith("/src/")
        ? join(process.cwd(), specifier)
        : null
  return target !== null && (target === TEST_DIR || target.startsWith(TEST_DIR + sep))
}

function testImports(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map((match) => match[2])
    .filter((specifier) => resolvesToTestDir(file, specifier))
}

const productionFiles = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .map((path) => join(SRC, path))
  .filter((path) => /\.[cm]?[jt]sx?$/.test(path))
  .filter((path) => !/\.test\.[jt]sx?$/.test(path) && !path.startsWith(TEST_DIR + sep))

describe("production modules", () => {
  it("never import from src/test", () => {
    expect(productionFiles.length).toBeGreaterThan(100)
    const violations = productionFiles.flatMap((file) =>
      testImports(file, readFileSync(file, "utf8")).map(
        (specifier) => `${relative(SRC, file)} imports ${specifier}`
      )
    )
    expect(violations).toEqual([])
  })

  it.each([
    'import { x } from "@/test/overview-fixtures"',
    'import type { x } from "../test/overview-fixtures"',
    'export * from "@/test/overview-fixtures"',
    'import "@/test/setup"',
    'const x = await import("@/test/overview-fixtures")',
    'import {\n  x,\n} from "@/test/overview-fixtures"',
  ])("detects %s", (source) => {
    expect(testImports(join(SRC, "pages", "overview.tsx"), source)).toHaveLength(1)
  })

  it("accepts a module that only has a similar name", () => {
    const source = 'import { x } from "@/testing/x"\nimport { y } from "@/lib/test-data"'
    expect(testImports(join(SRC, "App.tsx"), source)).toEqual([])
  })
})
