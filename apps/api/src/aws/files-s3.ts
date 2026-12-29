import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Files } from "../ports";

const UPLOAD_SECONDS = 300;
const LINK_SECONDS = 3600;

export function createS3Files(bucket: string, s3 = new S3Client({})): Files {
  return {
    /** S3 itself checks the key, the type and the size, so a changed form is refused. */
    async uploadForm(key, contentType, maxBytes) {
      const { url, fields } = await createPresignedPost(s3, { Bucket: bucket, Key: key, Fields: { "Content-Type": contentType }, Conditions: [["content-length-range", 1, maxBytes], ["eq", "$Content-Type", contentType]], Expires: UPLOAD_SECONDS });
      return { url, fields };
    },
    link: (key) => getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: LINK_SECONDS }),
    async remove(key) { await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); },
    async exists(key) {
      try { await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key })); return true; }
      catch (e) { if ((e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return false; throw e; }
    },
    async copy(from, to) { await s3.send(new CopyObjectCommand({ Bucket: bucket, CopySource: `${bucket}/${from}`, Key: to })); },
  };
}
