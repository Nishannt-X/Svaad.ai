import path from "node:path";
import type { NextConfig } from "next";
const config: NextConfig = {
  transpilePackages: ["@svaad/contracts"],
  turbopack: { root: path.resolve(process.cwd(), "../..") },
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  devIndicators: false,
  // Self-contained server bundle for the container image (infra: web service on Fargate).
  output: "standalone",
};
export default config;
