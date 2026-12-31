async function run() {
  const token = 'FLX-TOK-71BE-PRN';
  const backendUrl = 'https://fluxa16.vercel.app';
  
  try {
    const response = await fetch(`${backendUrl}/api/v1/connector/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': token }
    });
    console.log(response.status);
    console.log(await response.json());
  } catch (err: any) {
    console.error(err.name, err.message);
  }
}
run();
