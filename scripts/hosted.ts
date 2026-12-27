// What Render runs. With a TMS_API_KEY it is the real server, polling that TMS. Without one it is
// the demo with made-up customers. So adding or removing the key switches between the two.
await import(process.env.TMS_API_KEY ? "../src/server.ts" : "./demo.ts");

export {};
