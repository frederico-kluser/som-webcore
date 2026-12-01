// A static export (no server): the page, and the library's worker as a chunk of its own.
/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  distDir: 'dist',
};

export default nextConfig;
