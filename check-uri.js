const uri = process.env.MONGODB_URI;
if (!uri) {
  console.log("URI is MISSING");
} else if (uri.startsWith("mongodb+srv://") || uri.startsWith("mongodb://")) {
  console.log("URI Prefix: VALID");
  console.log("URI Length:", uri.length);
} else {
  console.log("URI Prefix: INVALID");
  console.log("URI Start:", uri.substring(0, 10));
}
