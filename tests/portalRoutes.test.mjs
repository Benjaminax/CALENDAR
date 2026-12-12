import assert from "node:assert/strict";
import test from "node:test";
import {
  getPortalRoute,
  getPortalRouteForRole,
  getPortalRoutePath,
  getRequiredPortalRole,
} from "../src/lib/portalRoutes.ts";

test("maps the three portal URLs to their distinct routes", () => {
  assert.equal(getPortalRoute("/student"), "student");
  assert.equal(getPortalRoute("/lecturer"), "lecturer");
  assert.equal(getPortalRoute("/admin"), "admin");
  assert.equal(getPortalRoute("/teacher"), "lecturer");
  assert.equal(getPortalRoute("/"), "home");
});

test("requires authentication only for the lecturer and admin routes", () => {
  assert.equal(getRequiredPortalRole("student"), null);
  assert.equal(getRequiredPortalRole("lecturer"), "Teacher");
  assert.equal(getRequiredPortalRole("admin"), "Admin");
});

test("uses canonical paths for portal navigation", () => {
  assert.equal(getPortalRoutePath("home"), "/");
  assert.equal(getPortalRoutePath("student"), "/student");
  assert.equal(getPortalRouteForRole("Teacher"), "lecturer");
  assert.equal(getPortalRouteForRole("Admin"), "admin");
});
