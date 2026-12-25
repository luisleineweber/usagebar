import { beforeEach, vi } from "vitest"

/** Import this in tests that check formatted text. The app itself uses the system locale. */
const { DateTimeFormat, NumberFormat } = Intl

beforeEach(() => {
  vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locale, options) {
    return new DateTimeFormat(locale ?? "en-US", options)
  })
  vi.spyOn(Intl, "NumberFormat").mockImplementation(function (locale, options) {
    return new NumberFormat(locale ?? "en-US", options)
  })
})
