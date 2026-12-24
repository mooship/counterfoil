# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately. Do not open a public issue, discussion or pull request.

Use [GitHub private vulnerability reporting](https://github.com/mooship/counterfoil/security/advisories/new) and include:

- what an attacker could do;
- the steps to reproduce it, using invented data;
- the version or commit you tested.

Never include real tokens, passkeys, exports or anyone's viewing history.

Counterfoil is maintained by one person in their own time. Reports are read as soon as possible, but no response time is guaranteed. Once a fix is available, the advisory is published with credit to the reporter unless they ask otherwise.

## Supported versions

Counterfoil has not been released yet. Until version 1.0.0, only the latest commit on `main` receives security fixes. After that, only the latest release does.

## Scope

In scope: the code in this repository, including sign-in, the OAuth provider, the MCP endpoint and the API.

Out of scope: third-party services, denial of service through sheer volume of traffic, and testing against an instance you do not run. Please test on your own deployment or a local copy.
