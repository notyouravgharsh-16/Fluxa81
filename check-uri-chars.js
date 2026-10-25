const uri = process.env.MONGODB_URI;
if (!uri) {
  console.log("URI is MISSING");
} else {
  console.log("Start:", uri.substring(0, 15));
  console.log("End:", uri.substring(uri.length - 5));
  console.log("Length:", uri.length);
  // Check for non-printable characters
  for (let i = 0; i < uri.length; i++) {
    const charCode = uri.charCodeAt(i);
    if (charCode < 32 || charCode > 126) {
      console.log(`Non-printable at index ${i}: charCode ${charCode}`);
    }
  }
}
