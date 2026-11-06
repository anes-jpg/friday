def calculate_file_hash(content: str) -> str:
    import hashlib
    return hashlib.sha256(content.encode()).hexdigest()
