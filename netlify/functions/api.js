const serverless = require("serverless-http");
const app = require("../../server");

const expressHandler = serverless(app);

exports.handler = async (event, context) => {
  // The redirect maps /api/orders to this function as
  // /.netlify/functions/api/api/orders. Restore the original Express path.
  event.path = String(event.path || "/").replace(/^\/\.netlify\/functions\/api/, "") || "/";

  try {
    await app.locals.connectDatabase();
    return await expressHandler(event, context);
  } catch (error) {
    console.error("Netlify API function error:", error.message);
    return {
      statusCode: 503,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "API temporarily unavailable. Check MongoDB configuration." })
    };
  }
};
