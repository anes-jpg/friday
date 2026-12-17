// One process, one stdin request through EOF, one JSON line, then natural exit.
import { LIMITS, parseRequest, protocolError } from './protocol.mjs';
import { dispatchRequest, errorResponse } from './planner.mjs';

let response;
try {
  if (process.argv.length !== 2) throw protocolError('unexpected_arguments', 'The planner does not accept command-line arguments.');
  const chunks = [];
  let received = 0;
  for await (const chunk of process.stdin) {
    received += chunk.length;
    if (received > LIMITS.inputBytes) {
      process.stdin.destroy();
      throw protocolError('input_too_large', 'The planner request exceeds the input byte limit.');
    }
    chunks.push(chunk);
  }
  response = dispatchRequest(parseRequest(Buffer.concat(chunks, received)));
} catch (error) {
  response = errorResponse('', error);
}
let output = JSON.stringify(response) + '\n';
if (Buffer.byteLength(output) > LIMITS.outputBytes) output = JSON.stringify(errorResponse(response.requestId, new Error('Output limit exceeded'))) + '\n';
process.stdout.write(output, (error) => { if (error) process.exitCode = 1; });
