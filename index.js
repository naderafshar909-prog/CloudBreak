export default {
  async fetch(request, env, ctx) {
    return new Response("Hello World! Cloudbreak is running!");
  }
};
