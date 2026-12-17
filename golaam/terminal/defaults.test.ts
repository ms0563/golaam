import { expect, test } from "bun:test"
import { firstRunChoices } from "./defaults"

test("the side panel starts hidden on the first run", () => {
  expect(firstRunChoices(() => undefined)).toEqual([["sidebar", "hide"]])
})

test("a choice already made (the user showed the panel) is never changed", () => {
  expect(firstRunChoices((key) => (key === "sidebar" ? "auto" : undefined))).toEqual([])
  expect(firstRunChoices((key) => (key === "sidebar" ? "hide" : undefined))).toEqual([])
})
