import { IFileProvider } from '../contracts/types';
import * as fs from 'fs';
import * as path from 'path';

export class LocalFileProvider implements IFileProvider {
  public async readFile(filePath: string): Promise<string> {
    return fs.promises.readFile(filePath, 'utf8');
  }

  public async writeFile(filePath: string, content: string): Promise<void> {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      await fs.promises.mkdir(dir, { recursive: true });
    }
    await fs.promises.writeFile(filePath, content, 'utf8');
  }

  public async copy(src: string, dest: string): Promise<void> {
    const dir = path.dirname(dest);
    if (!fs.existsSync(dir)) {
      await fs.promises.mkdir(dir, { recursive: true });
    }
    await fs.promises.copyFile(src, dest);
  }

  public async move(src: string, dest: string): Promise<void> {
    const dir = path.dirname(dest);
    if (!fs.existsSync(dir)) {
      await fs.promises.mkdir(dir, { recursive: true });
    }
    await fs.promises.rename(src, dest);
  }

  public async delete(filePath: string): Promise<boolean> {
    if (!fs.existsSync(filePath)) return false;
    const stat = await fs.promises.stat(filePath);
    if (stat.isDirectory()) {
      await fs.promises.rm(filePath, { recursive: true, force: true });
    } else {
      await fs.promises.unlink(filePath);
    }
    return true;
  }

  public async exists(filePath: string): Promise<boolean> {
    return fs.existsSync(filePath);
  }

  public async createDirectory(dirPath: string): Promise<void> {
    await fs.promises.mkdir(dirPath, { recursive: true });
  }

  public async readDirectory(dirPath: string): Promise<string[]> {
    return fs.promises.readdir(dirPath);
  }

  public async stat(filePath: string): Promise<{
    size: number;
    isDirectory: boolean;
    createdAt: string;
    updatedAt: string;
  }> {
    const info = await fs.promises.stat(filePath);
    return {
      size: info.size,
      isDirectory: info.isDirectory(),
      createdAt: info.birthtime.toISOString(),
      updatedAt: info.mtime.toISOString()
    };
  }
}
