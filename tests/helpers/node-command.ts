/**
 * A command that runs [script] in this node. On Windows the shell is PowerShell, and a program whose path stands in
 * quotes is a string there, not a call: `&` is what makes it run (cmd.exe needed no such thing).
 */
export function nodeCommand(script: string): string {
  const encoded = Buffer.from(script).toString('base64');
  const call = `"${process.execPath}" -e "eval(Buffer.from('${encoded}','base64').toString())"`;
  return process.platform === 'win32' ? `& ${call}` : call;
}
