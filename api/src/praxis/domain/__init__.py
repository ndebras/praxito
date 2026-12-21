"""Business layer: the only code that writes to the database.

The REST API, the MCP server and the worker all call these functions, so that a
task created by Claude follows exactly the same rules as one typed in the browser.
Functions flush but never commit: the caller owns the transaction.
"""
