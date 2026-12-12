export type PortalRoute = "home" | "student" | "lecturer" | "admin";

export function getPortalRoute(pathname: string): PortalRoute {
  const path = pathname.replace(/\/+$/, "").toLowerCase() || "/";
  if (path === "/student") return "student";
  if (path === "/lecturer" || path === "/teacher") return "lecturer";
  if (path === "/admin") return "admin";
  return "home";
}

export function getPortalRoutePath(route: PortalRoute): string {
  return route === "home" ? "/" : `/${route}`;
}

export function getRequiredPortalRole(route: PortalRoute): "Teacher" | "Admin" | null {
  if (route === "lecturer") return "Teacher";
  if (route === "admin") return "Admin";
  return null;
}

export function getPortalRouteForRole(role: "Teacher" | "Admin"): PortalRoute {
  return role === "Teacher" ? "lecturer" : "admin";
}
